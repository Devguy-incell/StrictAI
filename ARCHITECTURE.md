# StrictAI v3.7.0 Architectural Specification & System Design

StrictAI is a zero-emoji, security-hardened Socratic tutoring, NMT anti-cheat training, and Family Hub platform. All server and gateway logic runs on Node.js 20+ ESM (`server.mjs`, `server/kb-engine.mjs`, `worker/*.js`) with zero external runtime dependencies, paired with a Swiss Industrial 7-tab human-copy portal (`/`), dedicated iPhone/iPad installation guide (`/ios`), shared Ambient Glass Theme Studio (`css/theme-studio.css`, `js/theme-studio.js`), and an offline-capable PWA / Capacitor Android & iOS application (`/app/`).

---

## 1. High-Level System Architecture

```mermaid
graph TD
    subgraph Client ["Client Surfaces (Zero Emojis)"]
        Portal["7-Tab Portal (/)<br>index.html + js/landing.js + js/qr-svg.js"]
        IOSGuide["iOS Install Guide (/ios)<br>ios.html + Safari 4-Step SVGs"]
        ThemeStudio["Ambient Glass Theme Studio<br>css/theme-studio.css + js/theme-studio.js"]
        App["Web PWA, Android APK & iOS IPA (/app/)<br>app/js/app-views-study.js + app-state.js"]
        Admin["Telemetry Dashboard (/admin)<br>admin.html"]
    end

    subgraph Server ["Node.js 20 ESM Server (server.mjs)"]
        HTTP["HTTP Router & Hardened Headers<br>CSP, Permissions-Policy, COOP, XPCDP"]
        RL["Unified IP Rate Limiter<br>checkUnifiedApiRateLimit + safeParseJson"]
        Artifacts["Direct APK/IPA Proxy + Cache<br>/download/strictai.apk & /download/strictai.ipa"]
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
        Firebase["Firebase Auth & Firestore<br>firestore.rules (18-SKU, errorNotebook, prepPlan)"]
    end

    Portal --> ThemeStudio
    IOSGuide --> ThemeStudio
    App --> ThemeStudio
    Portal -->|"/api/kb/catalog, /api/kb/method/:id"| KB
    Portal -->|"/api/public-stats"| Tel
    Portal -->|"/download/strictai.apk"| Artifacts
    IOSGuide -->|"/download/strictai.ipa"| Artifacts
    App -->|"/api/tutor, /api/tutor/photo"| GW
    App -->|"/api/payments/*"| Pay
    Admin -->|"/api/telemetry/summary (X-Admin-Key)"| Tel
    HTTP --> RL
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

## 2. Seven-Tab Swiss Industrial Portal (`/`), `/ios` & Ambient Glass Theme Studio

Implemented in `index.html`, `css/landing.css`, `js/landing.js`, `js/qr-svg.js`, `js/telemetry.js`, `ios.html`, `css/theme-studio.css`, and `js/theme-studio.js` with hash-synced tab routing (`#tab-overview`, `#tab-samples`, `#tab-stats`, `#tab-kb`, `#tab-parents`, `#tab-about`, `#tab-pricing`), Studio Platinum Light (default) / Anodized Matte Dark themes, zero technical jargon across visible copy, and a sticky mobile bottom CTA bar (`<= 768px`, responsive down to `360x800` with zero horizontal overflow):

| Tab / Surface | Purpose | Key Interactive Components |
| :--- | :--- | :--- |
| `#tab-overview` | Platform overview & human-language intro | Hero 3D StrictPass card switcher, `#cross-platform` 3-card showcase (Web, Android APK, iPhone/iPad `/ios`), 3-column honest comparison table, 6-step flow stepper, masked NMT test preview, direct `/download/strictai.apk` CTA + `#sl-apk-install-modal` with inline QR `<svg>` (`js/qr-svg.js`) |
| `#tab-samples` | Live Demo without registration | 5-question Mini NMT with protected Canvas (`c = ?`) & tab-exit monitor + 100–200 score projection, 5-style AI Tutor & Cheat-Block Sandbox (`#live-preview`), 3-question CEFR express test |
| `#tab-stats` | Preparation trajectory, NMT Radar, live metrics & ROI | Interactive **NMT Readiness Radar** (`#sl-nmt-radar-section`, `#sl-nmt-radar-svg`, `#sl-nmt-radar-poly`) with 4 subject sliders updating live forecast & weakest-subject badge, 4-week study rhythm breakdown, live `/api/public-stats` hydration, interactive Parent ROI Calculator sliders |
| `#tab-kb` | Open Curriculum Engine | 20 standard filter chips, country/subject/domain/search filters over `/api/kb/catalog`, XSS-safe method modal (`#sl-kb-modal`) backed by `/api/kb/method/:id` with `/app/?demo=1&tab=tutor&standard=...` launch CTA |
| `#tab-parents` | Family Hub preview | 2–4 child profile switcher, 100–200 subject forecast bars, focus/honesty audit log, interactive 4-digit PIN lock demo (`1234`) |
| `#tab-about` | Mission, transparency & contacts | Anti-"knowledge illusion" mission, 4 learning principles, honest «Кому StrictAI НЕ підійде» scenarios, support contacts (`support@strictai.ua`, `@strictai_support`), `/offer` & `/privacy` links, and direct APK/demo CTAs |
| `#tab-pricing` | StrictPass 18-SKU matrix & FAQ | 2x3 seat/cycle switcher (`Individual`/`Family` x `Monthly`/`Season`/`Annual`) across `StrictPass`/`Pro`/`MAX` + 10-question skeptical FAQ accordion |
| `/ios` (`ios.html`) | iPhone & iPad installation guide | Device-aware iOS detection, 4-step Safari "Add to Home Screen" SVG diagrams (`#ios-method-1`), AltStore/SideStore/Sideloadly unsigned `.ipa` instructions (`#ios-method-2`, `/download/strictai.ipa`), QR code for desktop handoff |
| Ambient Glass Theme Studio | Shared palette & glass customization | Floating FAB (`#sa-theme-studio-fab`), 60fps conic color wheel (`#sa-color-wheel-canvas`), glass intensity slider (`#sa-theme-intensity`), 4 presets (`graphite`, `aurora`, `indigo`, `emerald`), live WCAG AA auto-contrast badge (`>= 4.6:1`), `strictai_theme_studio` persistence & cross-surface sync across `/`, `/ios`, and `/app/` |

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
| `/health` | `GET`, `HEAD` | Public | Server liveness, version (`3.7.0`), gateway mode (`3-echelon`), storage health |
| `/ios` | `GET`, `HEAD` | Public | iPhone & iPad installation guide (`ios.html`) with Safari PWA steps and unsigned `.ipa` instructions |
| `/download/strictai.apk` | `GET`, `HEAD` | Public (rate-limited) | Direct Android APK download: serves local `dist/*.apk` or proxies latest GitHub Release `.apk` with 15-minute metadata cache & SSRF host allowlist |
| `/download/strictai.ipa` | `GET`, `HEAD` | Public (rate-limited) | Direct iOS IPA download: serves local `dist/*.ipa` or proxies latest GitHub Release `StrictAI-v*-ios*.ipa` with 15-minute metadata cache & SSRF host allowlist |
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

## 6. Web PWA, Android & iOS Capacitor App (`/app/`)

- **Boot & Deep-Linking (`app/js/app-state.js`)**: Parses `?demo=1`, `?tab=tutor|exams|control`, `?standard=<id>`, `?method=<id>`, and `?tier=&seats=&cycle=` into `preferredStandardId` / `tutorDraft` using strict `SAFE_STANDARD_IDS` allowlists.
- **Tutor Workspace (`app/js/app-views-study.js`, `app/js/app-curriculum.js`)**: Exposes `#sa-kb-standard-select` (`auto` or explicit standard such as `sg_math_cpa`), passes `preferredStandardId` to `/api/tutor` and `/api/tutor/photo`, renders `.sa-methodology-badge` (`Методика: <title> · <standard>`) beneath AI responses, and includes the **Scratchpad Vision Draw-to-Check** panel (`#sa-scratchpad-toggle-btn`, `#sa-scratchpad-canvas`, `#sa-scratchpad-send-btn`) exporting pen/grid/stamp drawings as JPEG to `/api/tutor/photo`.
- **60-Second Blitz Sprint & Smart Offline Queue (`app/js/app-views-study.js`, `app/js/app-state.js`, `app/js/app-main.js`)**: `#sa-blitz-start-btn` launches `#sa-blitz-modal` with a 60s timer, 4-subject NMT deck, combo multiplier (`x1`/`x2`/`x3`), and XP award (`completeBlitzSprint`). Offline mutations (`prepPlan`, `errorNotebook`, `study_event`, `blitz_sprint_completed`) queue into `offlineSyncQueue` (`strictai_offline_sync_queue_v1`) via `enqueueOfflineSync`, display live queue count in `#sa-net-status-pill`, and auto-flush via `flushOfflineSyncQueue` on `online` recovery.
- **Error Notebook & Personal NMT Prep Plan (`app/js/app-views-study.js`, `app/js/app-state.js`)**: Wrong answers in Exam mode automatically record into `errorNotebook` (`#sa-error-notebook-card`) and require two consecutive correct drill answers (`0/2` -> `1/2` -> `Закрито!`) in `#sa-error-drill-btn` / `#sa-error-drill-panel` (`users/{userId}/errorNotebook` in Firestore); `#sa-prep-plan-card` persists `prepPlan` (`targetScore` 150–200, `examDate`, `subjects`, `dailyMinutes`) with dynamic daily checklist completion tracking.
- **Anti-OCR Exam Mode (`app/js/app-anticheat.js`)**: Renders Canvas math problems with wave distortion, watermark, `c = ?` masking, 45s timer, 20s micro-checks, and tab-switch Honesty Index (`Індекс чесності`) tracking.
- **StrictPass Wallet, Family Hub & Weekly Report (`app/js/app-views-control.js`, `app/js/strictpass-3d.js`, `app/js/firebase-auth-core.js`)**: 18-SKU 3D metallic card selector, mandatory legal consent gate (`2026-12-v1`), Monobank invoice flow, 4-digit parent PIN lock, lecture assignment, and **Parent Weekly Report Export** (`#sa-parent-report-btn` -> `#sa-parent-report-modal` with print/PDF and XSS-escaped HTML download of focus stats, NMT forecast, honesty index, and active/mastered errors).
- **Android & iOS Capacitor Foundation (`capacitor.config.json`, `.github/workflows/build-ios.yml`)**: Packages `webDir: "app"` into `android/` (`npx cap sync android`) and `@capacitor/ios` via `build-ios.yml` (`macos-latest` `xcodebuild` unsigned `.ipa` + `.sha256` artifact and GitHub Release publishing).

---

## 7. Security & Content Invariants

- **Hardened Cybersecurity Headers (`server.mjs`)**: Applies `Content-Security-Policy` (`CSP_POLICY`), `Permissions-Policy` (camera/mic blocked by default, `camera=(self), microphone=(self)` on `/app/*`), `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `X-Permitted-Cross-Domain-Policies: none`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Strict-Transport-Security`.
- **Safe JSON Parsing & Unified IP Rate Limiting (`server.mjs`, `worker/llm-proxy.js`, `worker/monobank-payments.js`)**: `safeParseJson()` enforces prototype-pollution stripping (`__proto__`, `constructor`, `prototype`), recursion depth (`maxDepth: 10`), and key bounds (`maxKeys: 200`). `checkUnifiedApiRateLimit()` applies IP-scoped sliding/KV rate limits across `/download/*`, `/api/payments/*`, `/api/telemetry`, `/api/tutor*`, `/api/kb/*`, `/api/public-stats`, and `/api/telemetry/summary`.
- **Zero Emojis**: Enforced across all HTML, JS, MJS, CSS, JSON, SVG, and KB files via `npm run check:emoji`.
- **Zero Internal Cost / Margin Leakage**: Internal unit costs or margin figures must never appear in client bundles, HTML, or public API payloads.
- **Zero Static Leakage**: `server.mjs` enforces `BLOCKED_EXACT_OR_PREFIX` (`.git`, `.env`, `server`, `kb`, `worker`, `tests`, `android`, `server.mjs`, `firestore.rules`, `package.json`, etc.) and `realpathSync` root confinement.
- **Firestore Security Rules (`firestore.rules`)**: Validates all 18 StrictPass SKU amounts server-side on order creation, blocks client-forged `active` status, and enforces strict schema validation on `users/{userId}.prepPlan` and `users/{userId}/errorNotebook/{errorId}`.
