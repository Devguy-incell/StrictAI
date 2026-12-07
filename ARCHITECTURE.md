# StrictAI v3.5.0 Architectural Specification & System Design

StrictAI is a zero-emoji, security-hardened Socratic tutoring, NMT anti-cheat training, and Family Hub platform. All server and gateway logic runs on Node.js 20+ ESM (`server.mjs`, `server/kb-engine.mjs`, `worker/*.js`) with zero external runtime dependencies, paired with a Swiss Industrial 6-tab marketing portal (`/`) and an offline-capable PWA / Capacitor Android application (`/app/`).

---

## 1. High-Level System Architecture

```mermaid
graph TD
    subgraph Client ["Client Surfaces (Zero Emojis)"]
        Portal["6-Tab Portal (/)<br>index.html + js/landing.js"]
        App["Web PWA & Android APK (/app/)<br>app/js/app-views-study.js + app-state.js"]
        Admin["Telemetry Dashboard (/admin)<br>admin.html"]
    end

    subgraph Server ["Node.js 20 ESM Server (server.mjs)"]
        HTTP["HTTP Router & Security Headers (CSP)"]
        KB["KB RAG Engine<br>server/kb-engine.mjs"]
        GW["3-Echelon AI Gateway<br>worker/llm-proxy.js"]
        Pay["Monobank 18-SKU Acquiring<br>worker/monobank-payments.js"]
        Tel["Telemetry & Public Stats<br>/api/telemetry + /api/public-stats"]
    end

    subgraph Data ["Data & External Services"]
        KBFiles[("Knowledge Base<br>kb/standards/index.json<br>kb/methods/*.json (Blocked /kb/*)")]
        Redis[("Upstash Redis REST<br>worker/upstash-store.js")]
        Gemini["Google Gemini API<br>Guardrail + Tutor + Vision"]
        Mono["Monobank Acquiring API<br>+ ECDSA P-256 Webhook"]
        Firebase["Firebase Auth & Firestore<br>firestore.rules (18-SKU StrictPass)"]
    end

    Portal -->|"/api/kb/catalog, /api/kb/method/:id"| KB
    Portal -->|"/api/public-stats"| Tel
    App -->|"/api/tutor, /api/tutor/photo"| GW
    App -->|"/api/payments/*"| Pay
    Admin -->|"/api/telemetry/summary (X-Admin-Key)"| Tel
    KBFiles --> KB
    GW --> KB
    GW --> Gemini
    Pay --> Mono
    Pay --> Redis
    GW --> Redis
    Tel --> Redis
    App --> Firebase
```

---

## 2. Six-Tab Swiss Industrial Portal (`/`)

Implemented in `index.html`, `css/landing.css`, `js/landing.js`, and `js/telemetry.js` with hash-synced tab routing (`#tab-overview`, `#tab-samples`, `#tab-stats`, `#tab-kb`, `#tab-parents`, `#tab-pricing`), Studio Platinum Light (default) / Anodized Matte Dark themes, and a sticky mobile bottom CTA bar (`<= 768px`, responsive down to `360x800` with zero horizontal overflow):

| Tab ID | Purpose | Key Interactive Components |
| :--- | :--- | :--- |
| `#tab-overview` | Platform overview & architecture | Hero 3D StrictPass card switcher, 3-column honest comparison table, 6-step flow stepper, 3-echelon Anti-OCR Canvas preview |
| `#tab-samples` | Live Demo without registration | 5-question Mini NMT with Anti-OCR Canvas (`c = ?`) & tab-exit monitor + 100–200 score projection, 5-style AI Tutor & Anti-Jailbreak Sandbox (`#live-preview`), 3-question CEFR express test |
| `#tab-stats` | Benchmarks, live metrics & ROI | Verified engineering benchmarks (`3` echelons, `37/37` red-team pass rate, `20 / 100` KB), live `/api/public-stats` hydration, interactive Parent ROI Calculator sliders |
| `#tab-kb` | Open Curriculum Engine | 20 standard filter chips, country/subject/domain/search filters over `/api/kb/catalog`, XSS-safe method modal (`#sl-kb-modal`) backed by `/api/kb/method/:id` with `/app/?demo=1&tab=tutor&standard=...` launch CTA |
| `#tab-parents` | Family Hub preview | 2–4 child profile switcher, 100–200 subject forecast bars, focus/jailbreak audit log, interactive 4-digit PIN lock demo (`1234`) |
| `#tab-pricing` | StrictPass 18-SKU matrix & FAQ | 2x3 seat/cycle switcher (`Individual`/`Family` x `Monthly`/`Season`/`Annual`) across `StrictPass`/`Pro`/`MAX` + 10-question skeptical FAQ accordion |

---

## 3. Knowledge Base & BM25 RAG Engine (`kb/` + `server/kb-engine.mjs`)

### 3.1 Structured Curriculum Corpus
- **`kb/standards/index.json`**: 20 international and national educational standards (`ua_nmt_nush`, `sg_math_cpa`, `cefr_a1_c2`, `us_ap_sat_cc`, `uk_gcse_alevel`, `de_abitur_goethe`, `pl_matura_cke`, `ib_diploma`, `cambridge_igcse`, `fi_fncc`, `fr_bac_delf`, `es_ebau_dele`, `cn_gaokao_hsk`, `jp_mext`, `kr_csat`, `ca_ossd`, `ch_matura`, `nl_vwo`, `it_esame`, `ee_riigieksamid`).
- **`kb/methods/*.json`**: 100 pedagogical methods across 6 files (`math.json` [20], `ukrainian.json` [14], `history.json` [12], `stem.json` [16], `languages.json` [22], `cognitive.json` [16]).
- Each method defines `id`, `title`, `domain` (`school` | `language` | `meta`), `subjectId`, `standardIds`, `levels`, `socraticPromptDirective`, `stepFramework`, `commonMistakes`, and `diagnosticMicroCheck`.

### 3.2 `server/kb-engine.mjs`
- **Startup Validation**: Validates `>= 20` standards, `>= 100` methods, unique IDs, non-empty required fields, and valid `standardIds` references once at server boot.
- **Unicode BM25 Inverted Index**: Tokenizes and stems both Cyrillic (`UKR_SUFFIXES`) and Latin (`ENG_SUFFIXES`) terms with NFKC normalization.
- **Context Retrieval (`retrieveMethodologyContext`)**: Combines BM25 similarity with subject, domain/mode, level, and validated `preferredStandardId` boosts; returns `primaryMethod` metadata and `promptContext` capped strictly at `<= 600` characters (`MAX_PROMPT_CONTEXT_CHARS`).
- **Prompt-Injection Defense**: `validatePreferredStandardId` enforces `/^[a-z0-9_]{2,40}$/` against known standard IDs, rejecting arbitrary text or traversal strings (`null`). `sanitizePromptText` strips emojis, control characters, and `<`/`>`.
- **Public Catalog Isolation**: `listCatalog()` and `getMethodById()` return `toSafeMethodView()`, explicitly omitting raw `socraticPromptDirective`. Direct static access to `/kb/*` is blocked with `403 Forbidden` by `server.mjs`.

---

## 4. 3-Echelon AI Gateway & KB Integration (`worker/llm-proxy.js`)

1. **Echelon 1 (0-Token Deterministic Shield)**: Strict CORS origin allowlist, JSON schema field allowlist (`ALLOWED_REQUEST_FIELDS` / `PHOTO_ALLOWED_REQUEST_FIELDS`), forbidden client prompt/key field rejection (`systemPrompt`, `apiKey`, `tools`, etc.), per-user/IP/family rate limiting (`DEMO_DAILY_LIMIT: 25`, `TIER_DAILY_LIMITS`, `PHOTO_DAILY_LIMITS`, `FAMILY_POOL_MULTIPLIER: 3`), NFKC + zero-width/homoglyph folding, Base64/percent-encoded payload decoding, and EN/UK/RU jailbreak & cheat pattern blocks.
2. **Echelon 2 (Fail-Closed Pre-Flight Classifier)**: Calls `GUARDRAIL_MODEL` with strict JSON classification (`safe_study` vs `off_topic` / `jailbreak` / `prompt_injection` / `full_cheat_request`), failing closed on malformed output or upstream errors; for `/api/tutor/photo`, enforces Vision JSON structure and magic-byte JPEG/WebP validation (`<= 1.5 MB`).
3. **Echelon 3 (Server Prompt Assembly + KB Directive + Output Post-Filter)**:
   - `buildServerPrompt()` constructs system instructions exclusively from server whitelists (`PERSONA_PROMPTS`, `SUBJECT_WHITELIST`, `GRADE_GUIDANCE`, `TOPIC_WHITELIST`, `EXERCISE_WHITELIST`) plus `sanitizeMethodologyContext(kbResult.promptContext)`.
   - `postFilterOutput()` blocks leaked framing tags (`<student_input>`, `<system>`), Gemini keys (`AIzaSy...`), system prompt echoes, and KB directive leaks (`Серверна методична директива StrictAI KB`), substituting a safe Socratic template and stripping any emojis.
   - Both `/api/tutor` and `/api/tutor/photo` return `methodologyUsed: { id, title, standard, standardId }` so `/app/` renders the active methodology attribution badge.

---

## 5. HTTP API Specification (`server.mjs`)

| Endpoint | Method | Auth / Access | Description |
| :--- | :--- | :--- | :--- |
| `/health` | `GET`, `HEAD` | Public | Server liveness, version (`3.5.0`), gateway mode (`3-echelon`), storage health |
| `/app` | `GET`, `HEAD` | Public | `301` redirect to `/app/` preserving query string |
| `/offer`, `/privacy`, `/admin` | `GET`, `HEAD` | Public HTML | Legal documents (`2026-12-v1`) and client-side admin dashboard shell (`noindex`) |
| `/api/kb/catalog` | `GET`, `HEAD` | Public (rate-limited) | Filterable standards & safe methods (`?subject=`, `?country=`, `?domain=`, `?standard=`, `?q=`); omits `socraticPromptDirective` |
| `/api/kb/method/:id` | `GET`, `HEAD` | Public (rate-limited) | Single safe method detail (`400` invalid/traversal ID, `404` unknown ID) |
| `/api/public-stats` | `GET`, `HEAD` | Public (rate-limited) | Non-PII live counters (`liveMetrics`), `knowledgeBase` counts, and `benchmarks`; zero orders/emails/keys |
| `/api/tutor`, `/api/tutor/photo` | `POST` | Origin + Quota | 3-Echelon Socratic text and homework photo gateway returning `methodologyUsed` |
| `/api/payments/create-invoice` | `POST` | Origin + Firebase JWT (live) | Server-canonical 18-SKU Monobank invoice creation |
| `/api/payments/order-status` | `GET` | Public | Server-verified order payment state (`pending` / `paid`) |
| `/api/payments/webhook`, `/api/payments/monobank/webhook` | `POST` | ECDSA P-256 `X-Sign` | Monobank payment confirmation & idempotent Firestore entitlement activation |
| `/api/telemetry` | `POST` | Origin (rate-limited) | Non-PII funnel & client error ingestion (`ALLOWED_TELEMETRY_EVENTS`, PII key/email blocker) |
| `/api/telemetry/summary` | `GET`, `HEAD` | `X-Admin-Key` (timing-safe + 429 lockout) | Admin KPIs, funnel conversions, gateway stats, and sanitized `recentOrders` |

---

## 6. Web PWA & Android Capacitor App (`/app/`)

- **Boot & Deep-Linking (`app/js/app-state.js`)**: Parses `?demo=1`, `?tab=tutor|exams|control`, `?standard=<id>`, `?method=<id>`, and `?tier=&seats=&cycle=` into `preferredStandardId` / `tutorDraft` using strict `SAFE_STANDARD_IDS` allowlists.
- **Tutor Workspace (`app/js/app-views-study.js`, `app/js/app-curriculum.js`)**: Exposes `#sa-kb-standard-select` (`auto` or explicit standard such as `sg_math_cpa`), passes `preferredStandardId` to `/api/tutor` and `/api/tutor/photo`, and renders `.sa-methodology-badge` (`Методика: <title> · <standard>`) beneath AI responses.
- **Anti-OCR Exam Mode (`app/js/app-anticheat.js`)**: Renders Canvas math problems with wave distortion, watermark, `c = ?` masking, 45s timer, 20s micro-checks, and tab-switch Trust Score tracking.
- **StrictPass Wallet & Family Hub (`app/js/app-views-control.js`, `app/js/strictpass-3d.js`, `app/js/firebase-auth-core.js`)**: 18-SKU 3D metallic card selector, mandatory legal consent gate (`2026-12-v1`), Monobank invoice flow, 4-digit parent PIN lock, and lecture assignment.
- **Android Build (`capacitor.config.json`)**: Packages `webDir: "app"` into `android/` via `npx cap sync android`.

---

## 7. Security & Content Invariants

- **Zero Emojis**: Enforced across all HTML, JS, MJS, CSS, JSON, SVG, and KB files via `npm run check:emoji`.
- **Zero Internal Cost / Margin Leakage**: Internal unit costs or margin figures must never appear in client bundles, HTML, or public API payloads.
- **Zero Static Leakage**: `server.mjs` enforces `BLOCKED_EXACT_OR_PREFIX` (`.git`, `.env`, `server`, `kb`, `worker`, `tests`, `android`, `server.mjs`, `firestore.rules`, `package.json`, etc.) and `realpathSync` root confinement.
- **Firestore Security Rules (`firestore.rules`)**: Validates all 18 StrictPass SKU amounts server-side on order creation and blocks client-forged `active` status.
