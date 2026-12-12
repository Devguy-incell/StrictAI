import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  handlePhotoTutorRequest,
  handleTutorRequest,
  isOriginAllowed,
  safeParseJson
} from './worker/llm-proxy.js';
export { safeParseJson };
import {
  createUpstashRateLimitKV,
  createUpstashStore
} from './worker/upstash-store.js';
import {
  handleCreateInvoice,
  handleMonobankWebhook,
  handleOrderStatus
} from './worker/monobank-payments.js';
import { getKbEngine } from './server/kb-engine.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const REAL_ROOT_DIR = fs.realpathSync(ROOT_DIR);

const PORT = Number(process.env.PORT) || 8080;
const HOST = '0.0.0.0';
const SERVER_VERSION = '3.7.0';
const MAX_BODY_BYTES = 65536;
const MAX_PHOTO_BODY_BYTES = 2400000;
const TELEMETRY_MAX_BODY_BYTES = 16384;
const TELEMETRY_MAX_BATCH_EVENTS = 50;
const TELEMETRY_RATE_LIMIT_MAX = 120;
const PUBLIC_API_RATE_LIMIT_MAX = 240;
const PAYMENTS_RATE_LIMIT_MAX = 60;
const TELEMETRY_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const APK_DOWNLOAD_RATE_LIMIT_MAX = 30;
const APK_DOWNLOAD_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DOWNLOAD_RATE_LIMIT_WINDOW_SEC = 15 * 60;
const API_RATE_LIMIT_WINDOW_SEC = 60 * 60;
const APK_CACHE_TTL_MS = 15 * 60 * 1000;
const APK_FETCH_TIMEOUT_MS = 10000;
const APK_STREAM_IDLE_TIMEOUT_MS = 30000;
const APK_MAX_REDIRECT_HOPS = 5;
const APK_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_APK_RELEASE_API_URL =
  'https://api.github.com/repos/Devguy-incell/StrictAI/releases/latest';
const GITHUB_APK_ALLOWED_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'api.github.com'
]);
const ADMIN_AUTH_MAX_FAILURES = 10;
const ADMIN_AUTH_WINDOW_MS = 15 * 60 * 1000;
const MIN_ADMIN_KEY_LENGTH = 16;
const MAX_TELEMETRY_SESSIONS = 50000;
const MAX_TELEMETRY_ERRORS = 200;
const MAX_RATE_LIMIT_IPS = 10000;

const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://www.gstatic.com https://apis.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob: https://*.googleusercontent.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self' https://*.onrender.com https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.gstatic.com",
  "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'"
].join('; ');

const PERMISSIONS_POLICY_DEFAULT =
  'geolocation=(), payment=(), usb=(), magnetometer=(), gyroscope=(), camera=(), microphone=()';
const PERMISSIONS_POLICY_APP =
  'geolocation=(), payment=(), usb=(), magnetometer=(), gyroscope=(), camera=(self), microphone=(self)';

const SECURITY_HEADERS = Object.freeze({
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'Permissions-Policy': PERMISSIONS_POLICY_DEFAULT,
  'Content-Security-Policy': CSP_POLICY
});

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
});

const PUBLIC_EXACT_FILES = new Set([
  'index.html',
  'ios.html',
  'offer.html',
  'privacy.html',
  'admin.html',
  'app/index.html',
  'app/manifest.webmanifest',
  'app/sw.js'
]);

const PUBLIC_DIR_PREFIXES = [
  'css/',
  'js/',
  'assets/landing/',
  'app/css/',
  'app/js/',
  'app/assets/'
];

const BLOCKED_EXACT_OR_PREFIX = [
  '.git',
  '.github',
  '.env',
  '.firebaserc',
  '.gitignore',
  'worker',
  'tests',
  'android',
  'node_modules',
  'server',
  'kb',
  'docs',
  'dist',
  'server.mjs',
  'package.json',
  'package-lock.json',
  'firestore.rules',
  'render.yaml',
  'capacitor.config.json',
  'firebase.json',
  '_redirects'
];

export const ALLOWED_TELEMETRY_EVENTS = new Set([
  'landing_view',
  'cta_open_app',
  'cta_download_apk',
  'apk_download_started',
  'ipa_download_started',
  'ios_cta_click',
  'theme_studio_changed',
  'nmt_radar_updated',
  'blitz_sprint_completed',
  'offline_queue_synced',
  'pricing_toggle',
  'cta_tab_overview',
  'cta_tab_samples',
  'cta_tab_stats',
  'cta_tab_kb',
  'cta_tab_parents',
  'cta_tab_pricing',
  'cta_tab_about',
  'sample_nmt_completed',
  'sample_cefr_completed',
  'roi_calc_used',
  'kb_method_viewed',
  'error_notebook_drill',
  'prep_plan_updated',
  'parent_report_exported',
  'app_boot',
  'onboarding_complete',
  'legal_consent_accepted',
  'tutor_message_sent',
  'tutor_fallback_used',
  'nmt_exam_started',
  'nmt_exam_finished',
  'anticheat_violation',
  'strictpass_viewed',
  'monobank_invoice_created',
  'strictpass_order_created',
  'strictpass_paid',
  'client_error',
  'api_cold_start_ms'
]);

const ALLOWED_TELEMETRY_PLATFORMS = new Set([
  'web_landing',
  'web_pwa',
  'android_apk',
  'ios_ipa'
]);

const FORBIDDEN_PII_KEYS = new Set([
  'email',
  'name',
  'displayname',
  'phone',
  'password',
  'pin',
  'token',
  'apikey',
  'usermessage',
  'chattext',
  'prompt'
]);

const EMAIL_LIKE_RE = /@.*\./;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

function createEmptyTelemetryStore() {
  const funnel = {};
  for (const eventName of ALLOWED_TELEMETRY_EVENTS) {
    funnel[eventName] = 0;
  }
  return {
    startedAtMs: Date.now(),
    sessions: new Set(),
    totalEvents: 0,
    funnel,
    platforms: {
      web_landing: 0,
      web_pwa: 0,
      android_apk: 0,
      ios_ipa: 0
    },
    coldStartSumMs: 0,
    coldStartCount: 0,
    clientErrors: new Map(),
    rateLimits: new Map(),
    publicApiRateLimits: new Map(),
    apkDownloadRateLimits: new Map(),
    adminAuthFailures: new Map(),
    aiGateway: {
      total: 0,
      photoScans: 0,
      liveOk: 0,
      echelon1Blocks: 0,
      echelon2Blocks: 0,
      echelon3Blocks: 0,
      fallbacks: 0,
      latencySumMs: 0
    }
  };
}

let telemetryStore = createEmptyTelemetryStore();
const releaseArtifactCache = {
  apk: null,
  ipa: null
};
const RESPONSE_PATHNAME_MAP = new WeakMap();

export function resetTelemetryStore() {
  telemetryStore = createEmptyTelemetryStore();
}

export function resetApkDownloadCache() {
  releaseArtifactCache.apk = null;
  telemetryStore.apkDownloadRateLimits.clear();
}

export function resetIpaDownloadCache() {
  releaseArtifactCache.ipa = null;
}

function readEnvValue(envOverrides, key) {
  if (
    envOverrides &&
    typeof envOverrides === 'object' &&
    Object.prototype.hasOwnProperty.call(envOverrides, key) &&
    envOverrides[key] !== undefined
  ) {
    return envOverrides[key];
  }
  return process.env[key];
}

function buildEnvSource(envOverrides) {
  const merged = { ...process.env };
  if (isPlainObject(envOverrides)) {
    for (const [key, val] of Object.entries(envOverrides)) {
      if (val === undefined) {
        delete merged[key];
      } else {
        merged[key] = val;
      }
    }
  }
  return merged;
}

function getUtcDay() {
  return new Date().toISOString().slice(0, 10);
}

function getStorageHealth(upstashStore) {
  if (upstashStore && typeof upstashStore.getHealthStatus === 'function') {
    const status = upstashStore.getHealthStatus();
    if (status && typeof status === 'object') {
      return {
        persistent: Boolean(status.persistent),
        backend: typeof status.backend === 'string' && status.backend ? status.backend : 'memory'
      };
    }
  }
  return { persistent: false, backend: 'memory' };
}

function buildWorkerEnv(port = PORT, envOverrides = {}, extra = {}) {
  const origins = new Set([
    'https://strictai.onrender.com',
    'capacitor://localhost',
    'https://localhost',
    'http://localhost:8080',
    'http://127.0.0.1:8080',
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`
  ]);

  const addOrigins = (raw) => {
    if (typeof raw !== 'string') return;
    for (const part of raw.split(',')) {
      const normalized = part.trim().replace(/\/+$/, '');
      if (normalized) origins.add(normalized);
    }
  };

  addOrigins(readEnvValue(envOverrides, 'ALLOWED_ORIGINS'));
  addOrigins(readEnvValue(envOverrides, 'RENDER_EXTERNAL_URL'));

  return {
    GEMINI_API_KEYS: readEnvValue(envOverrides, 'GEMINI_API_KEYS') || '',
    GUARDRAIL_MODEL: readEnvValue(envOverrides, 'GUARDRAIL_MODEL') || 'gemini-3.5-flash-lite',
    TUTOR_MODEL: readEnvValue(envOverrides, 'TUTOR_MODEL') || 'gemini-3.5-flash-lite',
    VISION_MODEL: readEnvValue(envOverrides, 'VISION_MODEL') || '',
    DEMO_DAILY_LIMIT: readEnvValue(envOverrides, 'DEMO_DAILY_LIMIT') || '25',
    ALLOW_CLIENT_TIER_HINT: readEnvValue(envOverrides, 'ALLOW_CLIENT_TIER_HINT') === 'true' ? 'true' : 'false',
    FIREBASE_PROJECT_ID: readEnvValue(envOverrides, 'FIREBASE_PROJECT_ID') || 'stirctai',
    FIREBASE_JWKS_JSON: readEnvValue(envOverrides, 'FIREBASE_JWKS_JSON') || '',
    FIREBASE_SERVICE_ACCOUNT_JSON: readEnvValue(envOverrides, 'FIREBASE_SERVICE_ACCOUNT_JSON') || '',
    UPSTASH_REDIS_REST_URL: readEnvValue(envOverrides, 'UPSTASH_REDIS_REST_URL') || '',
    UPSTASH_REDIS_REST_TOKEN: readEnvValue(envOverrides, 'UPSTASH_REDIS_REST_TOKEN') || '',
    MONOBANK_TOKEN: readEnvValue(envOverrides, 'MONOBANK_TOKEN') || '',
    MONOBANK_PUBLIC_KEY: readEnvValue(envOverrides, 'MONOBANK_PUBLIC_KEY') || '',
    MONOBANK_REDIRECT_URL: readEnvValue(envOverrides, 'MONOBANK_REDIRECT_URL') || '',
    MONOBANK_WEBHOOK_URL: readEnvValue(envOverrides, 'MONOBANK_WEBHOOK_URL') || '',
    APP_BASE_URL: readEnvValue(envOverrides, 'APP_BASE_URL') || '',
    RENDER_EXTERNAL_URL: readEnvValue(envOverrides, 'RENDER_EXTERNAL_URL') || '',
    RATE_LIMIT_KV: extra.rateLimitKV,
    ALLOWED_ORIGINS: Array.from(origins).join(',')
  };
}

function resolveResponsePathname(pathnameOrRes) {
  if (typeof pathnameOrRes === 'string') return pathnameOrRes;
  if (pathnameOrRes && typeof pathnameOrRes === 'object') {
    return RESPONSE_PATHNAME_MAP.get(pathnameOrRes) || '';
  }
  return '';
}

function resolvePermissionsPolicy(pathname) {
  return typeof pathname === 'string' && pathname.startsWith('/app/')
    ? PERMISSIONS_POLICY_APP
    : PERMISSIONS_POLICY_DEFAULT;
}

function applySecurityHeaders(headersObj = {}, pathnameOrRes = '') {
  const pathname = resolveResponsePathname(pathnameOrRes);
  const merged = {
    ...SECURITY_HEADERS,
    'Permissions-Policy': resolvePermissionsPolicy(pathname)
  };
  const lowerIndex = new Map(Object.keys(merged).map((k) => [k.toLowerCase(), k]));
  for (const [key, val] of Object.entries(headersObj)) {
    if (val === undefined || val === null) continue;
    const existing = lowerIndex.get(key.toLowerCase());
    if (existing && existing !== key) {
      delete merged[existing];
    }
    merged[key] = val;
    lowerIndex.set(key.toLowerCase(), key);
  }
  return merged;
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Payload too large');
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload, sendBody = true, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(
    statusCode,
    applySecurityHeaders(
      {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...extraHeaders
      },
      res
    )
  );
  res.end(sendBody ? body : undefined);
}

function sendText(res, statusCode, text, sendBody = true, extraHeaders = {}) {
  res.writeHead(
    statusCode,
    applySecurityHeaders(
      {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        ...extraHeaders
      },
      res
    )
  );
  res.end(sendBody ? text : undefined);
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function extractClientIp(req, envOverrides) {
  const isRender = String(readEnvValue(envOverrides, 'RENDER') ?? '').trim().toLowerCase() === 'true';
  if (isRender) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
  }
  const remote = req.socket?.remoteAddress;
  return typeof remote === 'string' && remote.trim() ? remote.trim() : '127.0.0.1';
}

function resolveCorsOrigin(req, workerEnv) {
  const origin = req.headers.origin;
  if (typeof origin !== 'string') {
    return { originPresent: false, originAllowed: false, corsOrigin: null };
  }
  const originAllowed = isOriginAllowed(origin, workerEnv);
  if (!originAllowed) {
    return { originPresent: true, originAllowed: false, corsOrigin: null };
  }
  try {
    const parsed = new URL(origin.trim());
    return {
      originPresent: true,
      originAllowed: true,
      corsOrigin: `${parsed.protocol}//${parsed.host}`.toLowerCase()
    };
  } catch {
    return { originPresent: true, originAllowed: false, corsOrigin: null };
  }
}

function checkWindowRateLimit(map, ip, maxCount, windowMs, nowMs = Date.now()) {
  if (map.size >= MAX_RATE_LIMIT_IPS) {
    for (const [key, entry] of map.entries()) {
      if (nowMs - entry.windowStart >= windowMs) {
        map.delete(key);
      }
    }
    if (map.size >= MAX_RATE_LIMIT_IPS) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
  }

  const existing = map.get(ip);
  if (!existing || nowMs - existing.windowStart >= windowMs) {
    map.set(ip, { count: 1, windowStart: nowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= maxCount) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((existing.windowStart + windowMs - nowMs) / 1000)
    );
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function resolvePositiveIntEnv(envOverrides, key, fallback) {
  const raw = readEnvValue(envOverrides, key);
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number.parseInt(String(raw).trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function resolveUnifiedRateLimitPolicy(pathname, envOverrides) {
  if (
    pathname === '/download/strictai.apk' ||
    pathname === '/download/strictai.ipa' ||
    pathname.startsWith('/download/')
  ) {
    return {
      bucket: 'download',
      windowSec: DOWNLOAD_RATE_LIMIT_WINDOW_SEC,
      maxCount: resolvePositiveIntEnv(
        envOverrides,
        'DOWNLOAD_RATE_LIMIT_MAX',
        APK_DOWNLOAD_RATE_LIMIT_MAX
      )
    };
  }
  if (pathname.startsWith('/api/payments/')) {
    return {
      bucket: 'payments',
      windowSec: API_RATE_LIMIT_WINDOW_SEC,
      maxCount: resolvePositiveIntEnv(envOverrides, 'PAYMENTS_RATE_LIMIT_MAX', PAYMENTS_RATE_LIMIT_MAX)
    };
  }
  if (pathname === '/api/telemetry') {
    const publicMax = resolvePositiveIntEnv(
      envOverrides,
      'PUBLIC_API_RATE_LIMIT_MAX',
      PUBLIC_API_RATE_LIMIT_MAX
    );
    const telemetryMax = resolvePositiveIntEnv(
      envOverrides,
      'TELEMETRY_RATE_LIMIT_MAX',
      TELEMETRY_RATE_LIMIT_MAX
    );
    return {
      bucket: 'telemetry',
      windowSec: API_RATE_LIMIT_WINDOW_SEC,
      maxCount: Math.min(telemetryMax, publicMax)
    };
  }
  if (
    pathname === '/api/tutor' ||
    pathname === '/api/tutor/photo' ||
    pathname.startsWith('/api/kb/') ||
    pathname === '/api/public-stats' ||
    pathname === '/api/telemetry/summary'
  ) {
    return {
      bucket: 'public_api',
      windowSec: API_RATE_LIMIT_WINDOW_SEC,
      maxCount: resolvePositiveIntEnv(
        envOverrides,
        'PUBLIC_API_RATE_LIMIT_MAX',
        PUBLIC_API_RATE_LIMIT_MAX
      )
    };
  }
  return null;
}

async function incrementRateLimitCounter(rateLimitKV, key, windowSec, fallbackMap, ip, maxCount, nowMs) {
  if (rateLimitKV && typeof rateLimitKV.incr === 'function') {
    try {
      const count = await rateLimitKV.incr(key, windowSec);
      if (Number.isFinite(count)) {
        return { usedKv: true, count };
      }
    } catch {
      // Fallback to local memory window below
    }
  } else if (
    rateLimitKV &&
    typeof rateLimitKV.get === 'function' &&
    typeof rateLimitKV.put === 'function'
  ) {
    try {
      const raw = await rateLimitKV.get(key);
      const next = (raw ? Number.parseInt(String(raw), 10) || 0 : 0) + 1;
      await rateLimitKV.put(key, String(next), { expirationTtl: windowSec });
      return { usedKv: true, count: next };
    } catch {
      // Fallback to local memory window below
    }
  }

  const localRes = checkWindowRateLimit(fallbackMap, ip, maxCount, windowSec * 1000, nowMs);
  return { usedKv: false, allowed: localRes.allowed, retryAfterSec: localRes.retryAfterSec };
}

export async function checkUnifiedApiRateLimit(
  req,
  res,
  pathname,
  boundPort,
  serverOptions = {},
  stores = {}
) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return true;

  const policy = resolveUnifiedRateLimitPolicy(pathname, serverOptions.envOverrides);
  if (!policy) return true;

  const nowMs = Date.now();
  const windowStartSec = Math.floor(nowMs / (policy.windowSec * 1000)) * policy.windowSec;
  const retryAfterSec = Math.max(1, windowStartSec + policy.windowSec - Math.floor(nowMs / 1000));
  const ip = extractClientIp(req, serverOptions.envOverrides);
  const ipSeg = String(ip || '127.0.0.1').replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 64);
  const kvKey = `rl_unified:${policy.bucket}:${windowStartSec}:${ipSeg}`;

  const fallbackStore =
    stores.unifiedFallbackMaps || (stores.unifiedFallbackMaps = new Map());
  let bucketMap = fallbackStore.get(policy.bucket);
  if (!bucketMap) {
    bucketMap = new Map();
    fallbackStore.set(policy.bucket, bucketMap);
  }

  const resCount = await incrementRateLimitCounter(
    stores.rateLimitKV,
    kvKey,
    policy.windowSec,
    bucketMap,
    ip,
    policy.maxCount,
    nowMs
  );

  const allowed = resCount.usedKv ? resCount.count <= policy.maxCount : resCount.allowed;
  if (allowed) return true;

  const effectiveRetry = resCount.usedKv ? retryAfterSec : resCount.retryAfterSec;
  const workerEnv = buildWorkerEnv(boundPort, serverOptions.envOverrides, {
    rateLimitKV: stores.rateLimitKV
  });
  const { corsOrigin } = resolveCorsOrigin(req, workerEnv);
  const extraHeaders = {
    'Retry-After': String(effectiveRetry),
    ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin, Vary: 'Origin' } : {})
  };
  sendJson(
    res,
    429,
    { ok: false, error: 'rate_limit_exceeded' },
    method !== 'HEAD',
    extraHeaders
  );
  return false;
}

function checkAdminAuthRateLimit(ip, nowMs = Date.now()) {
  const map = telemetryStore.adminAuthFailures;
  const entry = map.get(ip);
  if (!entry) return { allowed: true, retryAfterSec: 0 };
  if (nowMs - entry.windowStart >= ADMIN_AUTH_WINDOW_MS) {
    map.delete(ip);
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= ADMIN_AUTH_MAX_FAILURES) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((entry.windowStart + ADMIN_AUTH_WINDOW_MS - nowMs) / 1000)
    );
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordAdminAuthFailure(ip, nowMs = Date.now()) {
  const map = telemetryStore.adminAuthFailures;
  if (map.size >= MAX_RATE_LIMIT_IPS) {
    for (const [key, entry] of map.entries()) {
      if (nowMs - entry.windowStart >= ADMIN_AUTH_WINDOW_MS) {
        map.delete(key);
      }
    }
    if (map.size >= MAX_RATE_LIMIT_IPS) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
  }
  const existing = map.get(ip);
  if (!existing || nowMs - existing.windowStart >= ADMIN_AUTH_WINDOW_MS) {
    map.set(ip, { count: 1, windowStart: nowMs });
    return;
  }
  existing.count += 1;
}

function clearAdminAuthFailure(ip) {
  telemetryStore.adminAuthFailures.delete(ip);
}

function isForbiddenPiiKey(key) {
  const lower = key.toLowerCase();
  const compact = lower.replace(/[_-]/g, '');
  return FORBIDDEN_PII_KEYS.has(lower) || FORBIDDEN_PII_KEYS.has(compact);
}

function findPiiViolation(obj, depth = 0, skipKeys = null) {
  if (depth > 5) return 'props_too_deep';
  if (!isPlainObject(obj)) return null;

  for (const [key, val] of Object.entries(obj)) {
    if (skipKeys && skipKeys.has(key)) continue;
    if (isForbiddenPiiKey(key)) return 'pii_key_forbidden';

    if (typeof val === 'string') {
      if (EMAIL_LIKE_RE.test(val)) return 'pii_email_value_forbidden';
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && EMAIL_LIKE_RE.test(item)) {
          return 'pii_email_value_forbidden';
        }
        if (isPlainObject(item)) {
          const nested = findPiiViolation(item, depth + 1);
          if (nested) return nested;
        }
      }
    } else if (isPlainObject(val)) {
      const nested = findPiiViolation(val, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

function sanitizeShortText(value, fallback, maxLen = 160) {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

function constantTimeKeyMatch(expectedKey, providedKey) {
  const expectedDigest = crypto.createHash('sha256').update(expectedKey, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(providedKey, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

function isBlockedPath(rawPathname, decodedPathname) {
  if (!decodedPathname || decodedPathname.includes('\0') || rawPathname.includes('\0')) {
    return true;
  }
  if (rawPathname.includes('\\') || decodedPathname.includes('\\')) {
    return true;
  }
  const rawLower = rawPathname.toLowerCase();
  if (rawLower.includes('..') || decodedPathname.includes('..')) {
    return true;
  }

  const trimmed = decodedPathname.replace(/^\/+/, '');
  if (!trimmed) return false;

  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (seg.startsWith('.')) return true;
  }

  const first = segments[0].toLowerCase();
  for (const blocked of BLOCKED_EXACT_OR_PREFIX) {
    if (first === blocked || trimmed.toLowerCase() === blocked) {
      return true;
    }
  }
  return false;
}

function isAllowedPublicPath(relPosixPath) {
  if (PUBLIC_EXACT_FILES.has(relPosixPath)) return true;
  return PUBLIC_DIR_PREFIXES.some((prefix) => relPosixPath.startsWith(prefix));
}

function resolveCacheControl(relPosixPath, ext) {
  if (ext === '.webp') {
    return 'public, max-age=31536000, immutable';
  }
  if (
    ext === '.html' ||
    ext === '.js' ||
    ext === '.css' ||
    relPosixPath === 'app/sw.js'
  ) {
    return 'no-cache';
  }
  return 'no-cache';
}

function buildWebRequest(req, bodyBuf, boundPort, envOverrides, fallbackPath) {
  const headers = new Headers();
  if (Array.isArray(req.rawHeaders)) {
    for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) {
      const rawKey = req.rawHeaders[i];
      const rawVal = req.rawHeaders[i + 1];
      if (!rawKey || rawKey.toLowerCase() === 'cf-connecting-ip') continue;
      headers.append(rawKey, rawVal);
    }
  } else {
    for (const [key, val] of Object.entries(req.headers)) {
      if (key.toLowerCase() === 'cf-connecting-ip') continue;
      if (typeof val === 'string') {
        headers.set(key, val);
      } else if (Array.isArray(val)) {
        headers.set(key, val.join(', '));
      }
    }
  }
  headers.set('x-forwarded-for', extractClientIp(req, envOverrides));

  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = typeof protoHeader === 'string' && protoHeader.trim()
    ? protoHeader.split(',')[0].trim()
    : 'http';
  const host = req.headers.host || `127.0.0.1:${boundPort}`;
  const requestUrl = `${proto}://${host}${req.url || fallbackPath}`;

  const method = (req.method || 'GET').toUpperCase();
  return new Request(requestUrl, {
    method,
    headers,
    body: bodyBuf && bodyBuf.length > 0 ? bodyBuf : undefined
  });
}

function collectWebResponseHeaders(webRes) {
  const out = {};
  webRes.headers.forEach((val, key) => {
    out[key] = val;
  });
  return out;
}

function recordGatewayOutcome(parsed, latencyMs, { isPhoto = false, upstashStore = null } = {}) {
  const gw = telemetryStore.aiGateway;
  gw.total += 1;
  if (isPhoto) {
    gw.photoScans += 1;
  }
  gw.latencySumMs += latencyMs;

  let liveOk = 0;
  let fallbacks = 0;
  let echelon1Blocks = 0;
  let echelon2Blocks = 0;
  let echelon3Blocks = 0;

  if (parsed && parsed.ok === true && !parsed.fallback && !parsed.blocked) {
    gw.liveOk += 1;
    liveOk = 1;
  } else if (parsed && parsed.fallback === true) {
    gw.fallbacks += 1;
    fallbacks = 1;
  } else if (parsed && parsed.blocked === true && parsed.echelon === 1) {
    gw.echelon1Blocks += 1;
    echelon1Blocks = 1;
  } else if (parsed && parsed.blocked === true && parsed.echelon === 2) {
    gw.echelon2Blocks += 1;
    echelon2Blocks = 1;
  } else if (parsed && parsed.blocked === true && parsed.echelon === 3) {
    gw.echelon3Blocks += 1;
    echelon3Blocks = 1;
  }

  if (upstashStore && typeof upstashStore.recordAiGatewayStat === 'function') {
    Promise.resolve(
      upstashStore.recordAiGatewayStat(getUtcDay(), {
        total: 1,
        photoScans: isPhoto ? 1 : 0,
        isPhoto,
        liveOk,
        fallbacks,
        echelon1Blocks,
        echelon2Blocks,
        echelon3Blocks,
        latencyMs
      })
    ).catch(() => {});
  }
}

function recordPayloadTooLargeBlock(isPhoto, upstashStore) {
  telemetryStore.aiGateway.total += 1;
  if (isPhoto) {
    telemetryStore.aiGateway.photoScans += 1;
  }
  telemetryStore.aiGateway.echelon1Blocks += 1;
  if (upstashStore && typeof upstashStore.recordAiGatewayStat === 'function') {
    Promise.resolve(
      upstashStore.recordAiGatewayStat(getUtcDay(), {
        total: 1,
        photoScans: isPhoto ? 1 : 0,
        isPhoto,
        echelon1Blocks: 1
      })
    ).catch(() => {});
  }
}

async function handleApiTutor(req, res, boundPort, options = {}, stores = {}) {
  const { upstashStore = null, rateLimitKV = null, kbEngine = null } = stores;
  const method = (req.method || 'GET').toUpperCase();
  let bodyBuf = null;
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    try {
      bodyBuf = await readRequestBody(req, MAX_BODY_BYTES);
    } catch (err) {
      if (err && err.code === 'PAYLOAD_TOO_LARGE') {
        if (method === 'POST') {
          recordPayloadTooLargeBlock(false, upstashStore);
        }
        sendJson(res, 400, {
          ok: false,
          blocked: true,
          echelon: 1,
          category: 'length_exceeded',
          reason: 'payload_too_large'
        });
        return;
      }
      sendJson(res, 400, { ok: false, error: 'unreadable_body' });
      return;
    }
  }

  const webReq = buildWebRequest(req, bodyBuf, boundPort, options.envOverrides, '/api/tutor');
  const startMs = Date.now();
  const tutorOptions = {
    ...(typeof options.fetchImpl === 'function' ? { fetchImpl: options.fetchImpl } : {}),
    ...(kbEngine ? { kbEngine } : {})
  };
  const workerEnv = buildWorkerEnv(boundPort, options.envOverrides, { rateLimitKV });
  const webRes = await handleTutorRequest(webReq, workerEnv, tutorOptions);
  const latencyMs = Date.now() - startMs;

  const gatewayHeaders = collectWebResponseHeaders(webRes);
  const arrBuf = await webRes.arrayBuffer();

  if (method === 'POST' && arrBuf.byteLength > 0) {
    const ct = webRes.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      try {
        const parsed = JSON.parse(Buffer.from(arrBuf).toString('utf8'));
        recordGatewayOutcome(parsed, latencyMs, { isPhoto: false, upstashStore });
      } catch {
        // Ignore unparseable JSON bodies when recording gateway metrics.
      }
    }
  }

  res.writeHead(webRes.status, applySecurityHeaders(gatewayHeaders, res));
  res.end(arrBuf.byteLength > 0 ? Buffer.from(arrBuf) : undefined);
}

async function handleApiTutorPhoto(req, res, boundPort, options = {}, stores = {}) {
  const { upstashStore = null, rateLimitKV = null, kbEngine = null } = stores;
  const method = (req.method || 'GET').toUpperCase();
  const workerEnv = buildWorkerEnv(boundPort, options.envOverrides, { rateLimitKV });
  let bodyBuf = null;

  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > MAX_PHOTO_BODY_BYTES) {
      req.resume();
      if (method === 'POST') {
        recordPayloadTooLargeBlock(true, upstashStore);
      }
      sendJson(res, 413, {
        ok: false,
        blocked: true,
        echelon: 1,
        category: 'image_too_large',
        reason: 'image_too_large',
        error: 'payload_too_large',
        message: 'Файл завеликий. Зменшіть фото до 1.5 МБ і спробуйте знову.'
      });
      return;
    }

    try {
      bodyBuf = await readRequestBody(req, MAX_PHOTO_BODY_BYTES);
    } catch (err) {
      if (err && err.code === 'PAYLOAD_TOO_LARGE') {
        if (method === 'POST') {
          recordPayloadTooLargeBlock(true, upstashStore);
        }
        sendJson(res, 413, {
          ok: false,
          blocked: true,
          echelon: 1,
          category: 'image_too_large',
          reason: 'image_too_large',
          error: 'payload_too_large',
          message: 'Файл завеликий. Зменшіть фото до 1.5 МБ і спробуйте знову.'
        });
        return;
      }
      sendJson(res, 400, { ok: false, error: 'unreadable_body' });
      return;
    }
  }

  const webReq = buildWebRequest(req, bodyBuf, boundPort, options.envOverrides, '/api/tutor/photo');
  const startMs = Date.now();
  const tutorOptions = {
    ...(typeof options.fetchImpl === 'function' ? { fetchImpl: options.fetchImpl } : {}),
    ...(kbEngine ? { kbEngine } : {})
  };
  const webRes = await handlePhotoTutorRequest(webReq, workerEnv, tutorOptions);
  const latencyMs = Date.now() - startMs;

  const gatewayHeaders = collectWebResponseHeaders(webRes);
  const arrBuf = await webRes.arrayBuffer();

  if (method === 'POST' && arrBuf.byteLength > 0) {
    const ct = webRes.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      try {
        const parsed = JSON.parse(Buffer.from(arrBuf).toString('utf8'));
        recordGatewayOutcome(parsed, latencyMs, { isPhoto: true, upstashStore });
      } catch {
        // Ignore unparseable JSON bodies when recording gateway metrics.
      }
    }
  }

  res.writeHead(webRes.status, applySecurityHeaders(gatewayHeaders, res));
  res.end(arrBuf.byteLength > 0 ? Buffer.from(arrBuf) : undefined);
}

async function handleApiCreateInvoice(req, res, boundPort, options = {}, stores = {}) {
  const { upstashStore = null, rateLimitKV = null } = stores;
  const method = (req.method || 'GET').toUpperCase();
  let bodyBuf = null;

  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      req.resume();
      sendJson(res, 413, { ok: false, error: 'payload_too_large' });
      return;
    }
    try {
      bodyBuf = await readRequestBody(req, MAX_BODY_BYTES);
    } catch (err) {
      if (err && err.code === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { ok: false, error: 'payload_too_large' });
        return;
      }
      sendJson(res, 400, { ok: false, error: 'unreadable_body' });
      return;
    }
  }

  const webReq = buildWebRequest(
    req,
    bodyBuf,
    boundPort,
    options.envOverrides,
    '/api/payments/create-invoice'
  );
  const workerEnv = buildWorkerEnv(boundPort, options.envOverrides, { rateLimitKV });
  const webRes = await handleCreateInvoice(webReq, workerEnv, {
    store: upstashStore,
    fetchImpl: options.fetchImpl
  });

  const respHeaders = collectWebResponseHeaders(webRes);
  const arrBuf = await webRes.arrayBuffer();
  res.writeHead(webRes.status, applySecurityHeaders(respHeaders, res));
  res.end(arrBuf.byteLength > 0 ? Buffer.from(arrBuf) : undefined);
}

async function handleApiOrderStatus(req, res, boundPort, options = {}, stores = {}) {
  const { upstashStore = null, rateLimitKV = null } = stores;
  const webReq = buildWebRequest(
    req,
    null,
    boundPort,
    options.envOverrides,
    '/api/payments/order-status'
  );
  const workerEnv = buildWorkerEnv(boundPort, options.envOverrides, { rateLimitKV });
  const webRes = await handleOrderStatus(webReq, workerEnv, {
    store: upstashStore,
    fetchImpl: options.fetchImpl
  });

  const respHeaders = collectWebResponseHeaders(webRes);
  const arrBuf = await webRes.arrayBuffer();
  res.writeHead(webRes.status, applySecurityHeaders(respHeaders, res));
  res.end(arrBuf.byteLength > 0 ? Buffer.from(arrBuf) : undefined);
}

async function handleApiMonobankWebhook(req, res, boundPort, options = {}, stores = {}) {
  const { upstashStore = null, rateLimitKV = null } = stores;
  const method = (req.method || 'GET').toUpperCase();
  let bodyBuf = null;

  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      req.resume();
      sendJson(res, 413, { ok: false, error: 'payload_too_large' });
      return;
    }
    try {
      bodyBuf = await readRequestBody(req, MAX_BODY_BYTES);
    } catch (err) {
      if (err && err.code === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { ok: false, error: 'payload_too_large' });
        return;
      }
      sendJson(res, 400, { ok: false, error: 'unreadable_body' });
      return;
    }
    if (bodyBuf && bodyBuf.length > 0) {
      const precheck = safeParseJson(bodyBuf.toString('utf8'), { maxDepth: 10, maxKeys: 200 });
      if (!precheck.ok && precheck.error === 'unsafe_json_payload') {
        sendJson(res, 400, { ok: false, error: 'unsafe_json_payload' });
        return;
      }
    }
  }

  const webReq = buildWebRequest(
    req,
    bodyBuf,
    boundPort,
    options.envOverrides,
    '/api/payments/monobank/webhook'
  );
  const workerEnv = buildWorkerEnv(boundPort, options.envOverrides, { rateLimitKV });
  const webRes = await handleMonobankWebhook(webReq, workerEnv, {
    store: upstashStore,
    fetchImpl: options.fetchImpl
  });

  const respHeaders = collectWebResponseHeaders(webRes);
  const arrBuf = await webRes.arrayBuffer();

  if (webRes.status === 200 && arrBuf.byteLength > 0) {
    const ct = webRes.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      try {
        const parsed = JSON.parse(Buffer.from(arrBuf).toString('utf8'));
        if (parsed && (parsed.paid === true || parsed.activated === true) && !parsed.idempotent) {
          telemetryStore.funnel.strictpass_paid += 1;
          telemetryStore.totalEvents += 1;
          if (upstashStore && typeof upstashStore.recordTelemetryBatch === 'function') {
            await upstashStore
              .recordTelemetryBatch(getUtcDay(), [
                {
                  event: 'strictpass_paid',
                  platform: 'web_pwa',
                  sessionId: 'webhook_monobank'
                }
              ])
              .catch(() => {});
          }
        }
      } catch {
        // Ignore non-JSON payload
      }
    }
  }

  res.writeHead(webRes.status, applySecurityHeaders(respHeaders, res));
  res.end(arrBuf.byteLength > 0 ? Buffer.from(arrBuf) : undefined);
}

async function handleApiTelemetry(req, res, boundPort, options = {}, stores = {}) {
  const { upstashStore = null, rateLimitKV = null } = stores;
  const workerEnv = buildWorkerEnv(boundPort, options.envOverrides, { rateLimitKV });
  const { originPresent, originAllowed, corsOrigin } = resolveCorsOrigin(req, workerEnv);

  if (originPresent && !originAllowed) {
    sendJson(res, 403, {
      ok: false,
      blocked: true,
      category: 'cors_forbidden',
      reason: 'origin_not_allowed'
    });
    return;
  }

  const corsHeaders = corsOrigin
    ? { 'Access-Control-Allow-Origin': corsOrigin, Vary: 'Origin' }
    : { Vary: 'Origin' };

  const method = (req.method || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    if (!originAllowed) {
      sendJson(res, 403, { ok: false, error: 'origin_not_allowed' });
      return;
    }
    res.writeHead(
      204,
      applySecurityHeaders(
        {
          'Access-Control-Allow-Origin': corsOrigin,
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id, Authorization, X-Firebase-Auth, X-Firebase-Token',
          'Access-Control-Max-Age': '86400',
          Vary: 'Origin'
        },
        res
      )
    );
    res.end();
    return;
  }

  if (method !== 'POST') {
    sendJson(
      res,
      405,
      { ok: false, error: 'method_not_allowed' },
      true,
      { Allow: 'POST, OPTIONS', ...corsHeaders }
    );
    return;
  }

  const contentLength = Number(req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > TELEMETRY_MAX_BODY_BYTES) {
    req.resume();
    sendJson(res, 413, { ok: false, error: 'payload_too_large' }, true, corsHeaders);
    return;
  }

  let bodyBuf;
  try {
    bodyBuf = await readRequestBody(req, TELEMETRY_MAX_BODY_BYTES);
  } catch (err) {
    if (err && err.code === 'PAYLOAD_TOO_LARGE') {
      sendJson(res, 413, { ok: false, error: 'payload_too_large' }, true, corsHeaders);
      return;
    }
    sendJson(res, 400, { ok: false, error: 'unreadable_body' }, true, corsHeaders);
    return;
  }

  const jsonResult = safeParseJson(bodyBuf.toString('utf8'), { maxDepth: 10, maxKeys: 200 });
  if (!jsonResult.ok) {
    sendJson(res, 400, { ok: false, error: jsonResult.error }, true, corsHeaders);
    return;
  }
  const parsedBody = jsonResult.value;

  if (!isPlainObject(parsedBody)) {
    sendJson(res, 400, { ok: false, error: 'invalid_json' }, true, corsHeaders);
    return;
  }

  const rootPii = findPiiViolation(parsedBody, 0, new Set(['events']));
  if (rootPii) {
    sendJson(res, 400, { ok: false, error: rootPii }, true, corsHeaders);
    return;
  }

  const rawEvents = parsedBody.events;
  if (!Array.isArray(rawEvents) || rawEvents.length < 1 || rawEvents.length > TELEMETRY_MAX_BATCH_EVENTS) {
    sendJson(res, 400, { ok: false, error: 'invalid_events_batch' }, true, corsHeaders);
    return;
  }

  const defaultPlatform = typeof parsedBody.platform === 'string' ? parsedBody.platform.trim() : '';
  const defaultSessionId = typeof parsedBody.sessionId === 'string' ? parsedBody.sessionId.trim() : '';

  const validatedEvents = [];
  for (const ev of rawEvents) {
    if (!isPlainObject(ev)) {
      sendJson(res, 400, { ok: false, error: 'invalid_event_item' }, true, corsHeaders);
      return;
    }

    const eventName = typeof ev.event === 'string' ? ev.event.trim() : '';
    if (!ALLOWED_TELEMETRY_EVENTS.has(eventName)) {
      sendJson(res, 400, { ok: false, error: 'invalid_event_name' }, true, corsHeaders);
      return;
    }

    const platform = typeof ev.platform === 'string' ? ev.platform.trim() : defaultPlatform;
    if (!ALLOWED_TELEMETRY_PLATFORMS.has(platform)) {
      sendJson(res, 400, { ok: false, error: 'invalid_platform' }, true, corsHeaders);
      return;
    }

    const sessionId = typeof ev.sessionId === 'string' ? ev.sessionId.trim() : defaultSessionId;
    if (!SESSION_ID_RE.test(sessionId) || EMAIL_LIKE_RE.test(sessionId)) {
      sendJson(res, 400, { ok: false, error: 'invalid_session_id' }, true, corsHeaders);
      return;
    }

    const evPii = findPiiViolation(ev, 0, new Set(['props']));
    if (evPii) {
      sendJson(res, 400, { ok: false, error: evPii }, true, corsHeaders);
      return;
    }

    let props = {};
    if (ev.props !== undefined) {
      if (!isPlainObject(ev.props) || Object.keys(ev.props).length > 30) {
        sendJson(res, 400, { ok: false, error: 'invalid_event_props' }, true, corsHeaders);
        return;
      }
      const propsPii = findPiiViolation(ev.props, 0);
      if (propsPii) {
        sendJson(res, 400, { ok: false, error: propsPii }, true, corsHeaders);
        return;
      }
      props = ev.props;
    }

    let coldStartMs = null;
    if (eventName === 'api_cold_start_ms') {
      const rawMs = props.ms ?? props.durationMs ?? props.coldStartMs ?? props.value;
      if (typeof rawMs === 'number' && Number.isFinite(rawMs) && rawMs >= 0 && rawMs <= 300000) {
        coldStartMs = rawMs;
      }
    }

    let clientError = null;
    if (eventName === 'client_error') {
      clientError = {
        message: sanitizeShortText(props.message ?? props.error ?? props.errType, 'unknown_error'),
        source: sanitizeShortText(props.source ?? props.file, 'unknown')
      };
    }

    validatedEvents.push({ event: eventName, platform, sessionId, coldStartMs, clientError });
  }

  const batchPlatformCounts = { web_landing: 0, web_pwa: 0, android_apk: 0, ios_ipa: 0 };
  const nowIso = new Date().toISOString();

  for (const item of validatedEvents) {
    if (telemetryStore.sessions.size < MAX_TELEMETRY_SESSIONS) {
      telemetryStore.sessions.add(item.sessionId);
    }
    telemetryStore.totalEvents += 1;
    telemetryStore.funnel[item.event] += 1;
    telemetryStore.platforms[item.platform] += 1;
    batchPlatformCounts[item.platform] += 1;

    if (item.coldStartMs !== null) {
      telemetryStore.coldStartSumMs += item.coldStartMs;
      telemetryStore.coldStartCount += 1;
    }

    if (item.clientError) {
      const errKey = `${item.clientError.source}::${item.clientError.message}`;
      const existingErr = telemetryStore.clientErrors.get(errKey);
      if (existingErr) {
        existingErr.count += 1;
        existingErr.lastSeenAt = nowIso;
      } else if (telemetryStore.clientErrors.size < MAX_TELEMETRY_ERRORS) {
        telemetryStore.clientErrors.set(errKey, {
          message: item.clientError.message,
          source: item.clientError.source,
          count: 1,
          lastSeenAt: nowIso
        });
      }
    }
  }

  if (upstashStore && typeof upstashStore.recordTelemetryBatch === 'function') {
    await upstashStore.recordTelemetryBatch(getUtcDay(), validatedEvents).catch(() => {});
  }

  console.log(
    JSON.stringify({
      type: 'strictai_telemetry_batch',
      ts: nowIso,
      batchSize: validatedEvents.length,
      platforms: batchPlatformCounts,
      events: validatedEvents.map((e) => e.event)
    })
  );

  sendJson(res, 200, { ok: true, accepted: validatedEvents.length }, true, corsHeaders);
}

function sanitizeRecentOrderForSummary(ord) {
  if (!ord || typeof ord !== 'object') return null;
  return {
    orderId: ord.orderId || null,
    tier: ord.tier || null,
    seatType: ord.seatType || null,
    billingCycle: ord.billingCycle || null,
    amountUah: ord.amountUah ?? null,
    mode: ord.mode || null,
    status: ord.status || 'pending',
    createdAt: ord.createdAt || null,
    updatedAt: ord.updatedAt || null
  };
}

async function handleApiTelemetrySummary(req, res, options = {}, stores = {}) {
  const { upstashStore = null } = stores;
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(
      res,
      405,
      { ok: false, error: 'method_not_allowed' },
      true,
      { Allow: 'GET, HEAD' }
    );
    return;
  }

  const sendBody = method === 'GET';
  const rawExpectedKey = readEnvValue(options.envOverrides, 'ADMIN_TELEMETRY_KEY');
  const expectedKey = typeof rawExpectedKey === 'string'
    ? rawExpectedKey.trim()
    : '';
  const rawProvided = req.headers['x-admin-key'];
  const providedKey = typeof rawProvided === 'string' ? rawProvided.trim() : '';

  if (!expectedKey || expectedKey.length < MIN_ADMIN_KEY_LENGTH) {
    sendJson(res, 403, { ok: false, error: 'admin_telemetry_unconfigured' }, sendBody);
    return;
  }

  const ip = extractClientIp(req, options.envOverrides);
  const adminLimit = checkAdminAuthRateLimit(ip);
  if (!adminLimit.allowed) {
    sendJson(
      res,
      429,
      { ok: false, error: 'rate_limit_exceeded' },
      sendBody,
      { 'Retry-After': String(adminLimit.retryAfterSec) }
    );
    return;
  }

  if (!providedKey) {
    recordAdminAuthFailure(ip);
    sendJson(res, 401, { ok: false, error: 'missing_admin_key' }, sendBody);
    return;
  }
  if (!constantTimeKeyMatch(expectedKey, providedKey)) {
    recordAdminAuthFailure(ip);
    sendJson(res, 403, { ok: false, error: 'invalid_admin_key' }, sendBody);
    return;
  }
  clearAdminAuthFailure(ip);

  const storage = getStorageHealth(upstashStore);
  const utcDay = getUtcDay();
  const rawRecentOrders =
    upstashStore && typeof upstashStore.listRecentOrders === 'function'
      ? await upstashStore.listRecentOrders(20).catch(() => [])
      : [];
  const recentOrders = Array.isArray(rawRecentOrders)
    ? rawRecentOrders.map(sanitizeRecentOrderForSummary).filter(Boolean)
    : [];

  let persistentSummary = null;
  if (storage.persistent && upstashStore && typeof upstashStore.getTelemetrySummary === 'function') {
    persistentSummary = await upstashStore.getTelemetrySummary(utcDay).catch(() => null);
  }

  const zeroFunnel = {};
  for (const eventName of ALLOWED_TELEMETRY_EVENTS) {
    zeroFunnel[eventName] = 0;
  }

  const usePersistent = Boolean(persistentSummary && persistentSummary.persistent === true);
  const f = usePersistent
    ? { ...zeroFunnel, ...(persistentSummary.funnel || {}) }
    : { ...telemetryStore.funnel };

  const roundPct = (num, den) => (den > 0 ? Math.round((num / den) * 10000) / 100 : 0);
  const conversions = {
    landingToAppPct: roundPct(f.cta_open_app, f.landing_view),
    bootToOnboardingPct: roundPct(f.onboarding_complete, f.app_boot),
    strictpassToOrderPct: roundPct(f.strictpass_order_created, f.strictpass_viewed),
    nmtCompletionPct: roundPct(f.nmt_exam_finished, f.nmt_exam_started)
  };

  const platforms = usePersistent
    ? { web_landing: 0, web_pwa: 0, android_apk: 0, ios_ipa: 0, ...(persistentSummary.platforms || {}) }
    : { ...telemetryStore.platforms };

  const topClientErrors = usePersistent
    ? (Array.isArray(persistentSummary.topClientErrors) ? persistentSummary.topClientErrors : [])
    : Array.from(telemetryStore.clientErrors.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);

  const gw = telemetryStore.aiGateway;
  const psGw = usePersistent && persistentSummary.aiGateway ? persistentSummary.aiGateway : null;
  const aiGateway = psGw
    ? {
        total: psGw.total ?? 0,
        photoScans: psGw.photoScans ?? gw.photoScans ?? 0,
        liveOk: psGw.liveOk ?? 0,
        echelon1Blocks: psGw.echelon1Blocks ?? psGw.e1 ?? 0,
        echelon2Blocks: psGw.echelon2Blocks ?? psGw.e2 ?? 0,
        echelon3Blocks: psGw.echelon3Blocks ?? psGw.e3 ?? 0,
        fallbacks: psGw.fallbacks ?? 0,
        avgLatencyMs: psGw.avgLatencyMs ?? 0
      }
    : {
        total: gw.total,
        photoScans: gw.photoScans,
        liveOk: gw.liveOk,
        echelon1Blocks: gw.echelon1Blocks,
        echelon2Blocks: gw.echelon2Blocks,
        echelon3Blocks: gw.echelon3Blocks,
        fallbacks: gw.fallbacks,
        avgLatencyMs: gw.total > 0 ? Math.round(gw.latencySumMs / gw.total) : 0
      };

  const summary = {
    ok: true,
    version: SERVER_VERSION,
    uptimeSec: Math.floor((Date.now() - telemetryStore.startedAtMs) / 1000),
    storage,
    storageBackend: storage.backend,
    redisConfigured: Boolean(storage.persistent),
    uniqueSessions: usePersistent ? (persistentSummary.uniqueSessions ?? 0) : telemetryStore.sessions.size,
    totalEvents: usePersistent ? (persistentSummary.totalEvents ?? 0) : telemetryStore.totalEvents,
    funnel: f,
    conversions,
    platforms,
    aiGateway,
    coldStartAvgMs: usePersistent
      ? (persistentSummary.coldStartAvgMs ?? 0)
      : (telemetryStore.coldStartCount > 0
          ? Math.round(telemetryStore.coldStartSumMs / telemetryStore.coldStartCount)
          : 0),
    topClientErrors,
    recentOrders
  };

  sendJson(res, 200, summary, sendBody);
}

function preparePublicApiRequest(req, res, boundPort, options = {}, stores = {}) {
  const { rateLimitKV = null } = stores;
  const workerEnv = buildWorkerEnv(boundPort, options.envOverrides, { rateLimitKV });
  const { originPresent, originAllowed, corsOrigin } = resolveCorsOrigin(req, workerEnv);

  if (originPresent && !originAllowed) {
    sendJson(res, 403, {
      ok: false,
      blocked: true,
      category: 'cors_forbidden',
      reason: 'origin_not_allowed'
    });
    return null;
  }

  const corsHeaders = corsOrigin
    ? { 'Access-Control-Allow-Origin': corsOrigin, Vary: 'Origin' }
    : { Vary: 'Origin' };

  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    if (!originAllowed) {
      sendJson(res, 403, { ok: false, error: 'origin_not_allowed' });
      return null;
    }
    res.writeHead(
      204,
      applySecurityHeaders(
        {
          'Access-Control-Allow-Origin': corsOrigin,
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '86400',
          Vary: 'Origin'
        },
        res
      )
    );
    res.end();
    return null;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(
      res,
      405,
      { ok: false, error: 'method_not_allowed' },
      true,
      { Allow: 'GET, HEAD, OPTIONS', ...corsHeaders }
    );
    return null;
  }

  const sendBody = method === 'GET';
  return { sendBody, corsHeaders, hasOrigin: originPresent };
}

function resolvePublicCacheControl(ctx, publicMaxAgeSec) {
  return ctx && ctx.hasOrigin
    ? 'private, max-age=60'
    : `public, max-age=${publicMaxAgeSec}`;
}

function handleApiKbCatalog(req, res, parsedUrl, boundPort, options = {}, stores = {}) {
  const ctx = preparePublicApiRequest(req, res, boundPort, options, stores);
  if (!ctx) return;
  const { kbEngine } = stores;
  const sp = parsedUrl.searchParams;
  const catalog = kbEngine.listCatalog({
    subject: sp.get('subject') || '',
    country: sp.get('country') || '',
    domain: sp.get('domain') || '',
    standard: sp.get('standard') || '',
    q: sp.get('q') || ''
  });
  sendJson(
    res,
    200,
    { ok: true, ...catalog },
    ctx.sendBody,
    { 'Cache-Control': resolvePublicCacheControl(ctx, 300), ...ctx.corsHeaders }
  );
}

function handleApiKbMethod(req, res, rawPathname, decodedPathname, boundPort, options = {}, stores = {}) {
  const ctx = preparePublicApiRequest(req, res, boundPort, options, stores);
  if (!ctx) return;
  const { kbEngine } = stores;

  const rawLower = rawPathname.toLowerCase();
  if (
    rawLower.includes('..') ||
    rawLower.includes('%2f') ||
    rawLower.includes('%5c') ||
    rawLower.includes('\\') ||
    decodedPathname.includes('..') ||
    decodedPathname.includes('\\')
  ) {
    sendJson(res, 400, { ok: false, error: 'invalid_method_id' }, ctx.sendBody, ctx.corsHeaders);
    return;
  }

  const prefix = '/api/kb/method/';
  const methodId = decodedPathname.slice(prefix.length);
  if (!/^[a-z0-9_-]{2,80}$/.test(methodId)) {
    sendJson(res, 400, { ok: false, error: 'invalid_method_id' }, ctx.sendBody, ctx.corsHeaders);
    return;
  }

  const methodObj = kbEngine.getMethodById(methodId);
  if (!methodObj) {
    sendJson(res, 404, { ok: false, error: 'method_not_found' }, ctx.sendBody, ctx.corsHeaders);
    return;
  }

  sendJson(
    res,
    200,
    { ok: true, method: methodObj },
    ctx.sendBody,
    { 'Cache-Control': resolvePublicCacheControl(ctx, 300), ...ctx.corsHeaders }
  );
}

async function handleApiPublicStats(req, res, boundPort, options = {}, stores = {}) {
  const ctx = preparePublicApiRequest(req, res, boundPort, options, stores);
  if (!ctx) return;
  const { upstashStore = null, kbEngine } = stores;

  const storage = getStorageHealth(upstashStore);
  let persistentSummary = null;
  let lifetimeTotals = null;
  if (upstashStore && typeof upstashStore.getPublicStatsTotals === 'function') {
    lifetimeTotals = await upstashStore.getPublicStatsTotals().catch(() => null);
  }
  if (storage.persistent && upstashStore && typeof upstashStore.getTelemetrySummary === 'function') {
    persistentSummary = await upstashStore.getTelemetrySummary(getUtcDay()).catch(() => null);
  }

  const usePersistent = Boolean(persistentSummary && persistentSummary.persistent === true);
  const f = usePersistent ? (persistentSummary.funnel || {}) : telemetryStore.funnel;
  const gw = telemetryStore.aiGateway;
  const psGw = usePersistent && persistentSummary.aiGateway ? persistentSummary.aiGateway : null;

  const dayAnticheat = (f.nmt_exam_started || 0) + (f.anticheat_violation || 0);
  const dayJailbreaks = psGw
    ? (psGw.e1 ?? psGw.echelon1Blocks ?? 0) + (psGw.e2 ?? psGw.echelon2Blocks ?? 0) + (psGw.e3 ?? 0)
    : (gw.echelon1Blocks || 0) + (gw.echelon2Blocks || 0) + (gw.echelon3Blocks || 0);
  const gwTotal = psGw ? (psGw.total ?? 0) : (gw.total || 0);
  const dayTutorSessions = Math.max(gwTotal, f.tutor_message_sent || 0);
  const dayPhotoScans = psGw ? (psGw.photoScans ?? 0) : (gw.photoScans || 0);

  const anticheatChecks = Math.max(dayAnticheat, lifetimeTotals?.anticheatChecks || 0);
  const jailbreaksBlocked = Math.max(dayJailbreaks, lifetimeTotals?.jailbreaksBlocked || 0);
  const tutorSessions = Math.max(dayTutorSessions, lifetimeTotals?.tutorSessions || 0);
  const photoScans = Math.max(dayPhotoScans, lifetimeTotals?.photoScans || 0);

  const kbStats = kbEngine.getStats();

  sendJson(
    res,
    200,
    {
      ok: true,
      version: SERVER_VERSION,
      uptimeSec: Math.floor((Date.now() - telemetryStore.startedAtMs) / 1000),
      gatewayStatus: '3-echelon',
      knowledgeBase: kbStats,
      liveMetrics: {
        anticheatChecks,
        jailbreaksBlocked,
        tutorSessions,
        photoScans
      },
      benchmarks: {
        echelons: 3,
        redteamPassRate: '37/37',
        standardsCount: kbStats.standardsCount,
        methodsCount: kbStats.methodsCount
      }
    },
    ctx.sendBody,
    { 'Cache-Control': resolvePublicCacheControl(ctx, 60), ...ctx.corsHeaders }
  );
}

function sanitizeHeaderToken(value, fallback = 'latest') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\r\n\u0000-\u001F\u007F]/g, '').trim();
  return cleaned ? cleaned.slice(0, 64) : fallback;
}

function parseOverrideOrigin(rawApiUrl) {
  if (!rawApiUrl || rawApiUrl === DEFAULT_APK_RELEASE_API_URL) return null;
  try {
    const parsed = new URL(rawApiUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

const APK_ARTIFACT_CONFIG = Object.freeze({
  kind: 'apk',
  extension: '.apk',
  localStrictRe: /^StrictAI.*\.apk$/i,
  releaseStrictRe: /^StrictAI-v.*-android\.apk$/i,
  releaseFallbackRe: /\.apk$/i,
  contentType: 'application/vnd.android.package-archive',
  filename: 'StrictAI.apk',
  headerPrefix: 'X-StrictAI-APK',
  envApiUrlKey: 'APK_RELEASE_API_URL',
  telemetryEvent: 'apk_download_started',
  telemetrySessionId: 'server_apk_download',
  unavailableError: 'apk_temporarily_unavailable',
  unavailableJsonMessage:
    'Android APK тимчасово недоступний. Спробуйте ще раз за хвилину або відкрийте вебверсію /app/.',
  unavailableTitle: 'StrictAI APK тимчасово недоступний',
  unavailableBodyText:
    'Зараз не вдалося завантажити інсталяційний файл Android. Спробуйте повторити завантаження за кілька секунд або скористайтеся вебдодатком StrictAI.',
  retryPath: '/download/strictai.apk'
});

const IPA_ARTIFACT_CONFIG = Object.freeze({
  kind: 'ipa',
  extension: '.ipa',
  localStrictRe: /^StrictAI.*\.ipa$/i,
  releaseStrictRe: /^StrictAI-v.*-ios.*\.ipa$/i,
  releaseFallbackRe: /\.ipa$/i,
  contentType: 'application/octet-stream',
  filename: 'StrictAI.ipa',
  headerPrefix: 'X-StrictAI-IPA',
  envApiUrlKey: 'IPA_RELEASE_API_URL',
  telemetryEvent: 'ipa_download_started',
  telemetrySessionId: 'server_ipa_download',
  unavailableError: 'ipa_temporarily_unavailable',
  unavailableJsonMessage:
    'iOS IPA тимчасово недоступний. Спробуйте ще раз за хвилину або відкрийте сторінку /ios чи вебверсію /app/.',
  unavailableTitle: 'StrictAI IPA тимчасово недоступний',
  unavailableBodyText:
    'Зараз не вдалося завантажити інсталяційний файл iOS IPA. Спробуйте повторити завантаження за кілька секунд або скористайтеся вебдодатком StrictAI.',
  retryPath: '/download/strictai.ipa'
});

function isAllowedReleaseAssetUrl(rawUrl, overrideOrigin = null) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'https:' && GITHUB_APK_ALLOWED_HOSTS.has(host)) {
      return true;
    }
    if (overrideOrigin && parsed.origin === overrideOrigin) {
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    }
    return false;
  } catch {
    return false;
  }
}

function findLocalReleaseFile(cfg, serverOptions = {}) {
  const hasCustomDist =
    typeof serverOptions.distDir === 'string' && serverOptions.distDir.trim().length > 0;
  const candidateDir = hasCustomDist
    ? path.resolve(serverOptions.distDir)
    : path.join(ROOT_DIR, 'dist');

  let realDistDir;
  try {
    realDistDir = fs.realpathSync(candidateDir);
  } catch {
    return null;
  }

  if (!hasCustomDist) {
    const expectedDist = `${REAL_ROOT_DIR}${path.sep}dist`;
    if (realDistDir !== expectedDist && !realDistDir.startsWith(expectedDist + path.sep)) {
      return null;
    }
  }

  let entries;
  try {
    entries = fs.readdirSync(realDistDir, { withFileTypes: true });
  } catch {
    return null;
  }

  const candidates = [];
  for (const entry of entries) {
    if (!entry.name.toLowerCase().endsWith(cfg.extension)) continue;
    const joinedPath = path.join(realDistDir, entry.name);
    try {
      const realFilePath = fs.realpathSync(joinedPath);
      if (!realFilePath.startsWith(realDistDir + path.sep)) continue;
      if (!hasCustomDist && !realFilePath.startsWith(REAL_ROOT_DIR + path.sep)) continue;
      const stat = fs.statSync(realFilePath);
      if (!stat.isFile() || stat.size <= 0) continue;
      candidates.push({
        name: entry.name,
        realPath: realFilePath,
        size: stat.size,
        isStrictAiNamed: cfg.localStrictRe.test(entry.name),
        mtimeMs: stat.mtimeMs
      });
    } catch {
      continue;
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.isStrictAiNamed !== b.isStrictAiNamed) {
      return a.isStrictAiNamed ? -1 : 1;
    }
    if (b.mtimeMs !== a.mtimeMs) {
      return b.mtimeMs - a.mtimeMs;
    }
    return b.name.localeCompare(a.name);
  });

  return candidates[0];
}

function selectReleaseAsset(cfg, releaseJson) {
  const assets = Array.isArray(releaseJson?.assets) ? releaseJson.assets : [];
  const preferred = assets.find(
    (a) =>
      a &&
      typeof a.name === 'string' &&
      typeof a.browser_download_url === 'string' &&
      cfg.releaseStrictRe.test(a.name)
  );
  if (preferred) return preferred;

  return (
    assets.find(
      (a) =>
        a &&
        typeof a.name === 'string' &&
        typeof a.browser_download_url === 'string' &&
        cfg.releaseFallbackRe.test(a.name)
    ) || null
  );
}

function prefersJsonResponse(req) {
  const accept = String(req.headers.accept || '').toLowerCase();
  if (!accept) return false;
  const jsonIdx = accept.indexOf('application/json');
  if (jsonIdx === -1) return false;
  const htmlIdx = accept.indexOf('text/html');
  return htmlIdx === -1 || jsonIdx < htmlIdx;
}

function sendArtifactUnavailableFallback(req, res, cfg, sendBody) {
  const retryHeaders = { 'Retry-After': '60', 'Cache-Control': 'no-store' };
  if (prefersJsonResponse(req)) {
    sendJson(
      res,
      503,
      {
        ok: false,
        error: cfg.unavailableError,
        message: cfg.unavailableJsonMessage
      },
      sendBody,
      retryHeaders
    );
    return;
  }

  const html = [
    '<!doctype html>',
    '<html lang="uk">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${cfg.unavailableTitle}</title>`,
    '<style>body{font-family:system-ui,-apple-system,sans-serif;background:#f4f4f2;color:#111;margin:0;padding:24px;display:flex;min-height:100vh;align-items:center;justify-content:center}main{max-width:460px;background:#fff;border:1px solid #d4d4d0;padding:28px}h1{font-size:20px;margin:0 0 12px}p{line-height:1.5;margin:0 0 16px;color:#333}a{display:inline-block;padding:10px 16px;background:#111;color:#fff;text-decoration:none;margin-right:10px;font-weight:600}a.sec{background:#fff;color:#111;border:1px solid #111}</style>',
    '</head>',
    '<body>',
    '<main>',
    `<h1>${cfg.unavailableTitle}</h1>`,
    `<p>${cfg.unavailableBodyText}</p>`,
    `<a href="${cfg.retryPath}">Спробувати ще раз</a>`,
    '<a class="sec" href="/app/">Відкрити вебверсію</a>',
    '</main>',
    '</body>',
    '</html>'
  ].join('');

  res.writeHead(
    503,
    applySecurityHeaders(
      {
        'Content-Type': 'text/html; charset=utf-8',
        ...retryHeaders
      },
      res
    )
  );
  res.end(sendBody ? html : undefined);
}

function recordServerArtifactDownloadStarted(cfg, upstashStore) {
  telemetryStore.funnel[cfg.telemetryEvent] =
    (telemetryStore.funnel[cfg.telemetryEvent] || 0) + 1;
  telemetryStore.totalEvents += 1;
  if (upstashStore && typeof upstashStore.recordTelemetryBatch === 'function') {
    upstashStore
      .recordTelemetryBatch(getUtcDay(), [
        {
          event: cfg.telemetryEvent,
          platform: 'web_landing',
          sessionId: cfg.telemetrySessionId
        }
      ])
      .catch(() => {});
  }
}

async function fetchWithValidatedRedirects(initialUrl, options = {}) {
  const {
    fetchImpl,
    method = 'GET',
    headers = {},
    signal,
    overrideOrigin = null,
    maxHops = APK_MAX_REDIRECT_HOPS
  } = options;

  let currentUrl = initialUrl;
  const currentHeaders = { ...headers };
  let currentOrigin;
  try {
    currentOrigin = new URL(currentUrl).origin;
  } catch {
    throw new Error('Invalid APK upstream URL');
  }

  for (let hop = 0; hop <= maxHops; hop += 1) {
    const res = await fetchImpl(currentUrl, {
      method,
      redirect: 'manual',
      headers: currentHeaders,
      signal
    });
    if (!res) {
      throw new Error('Empty upstream response');
    }

    if (APK_REDIRECT_STATUSES.has(res.status)) {
      const location =
        res.headers && typeof res.headers.get === 'function'
          ? res.headers.get('location')
          : null;
      if (res.body && typeof res.body.cancel === 'function') {
        res.body.cancel().catch(() => {});
      }
      if (!location) {
        throw new Error(`APK redirect HTTP ${res.status} missing Location`);
      }
      if (hop >= maxHops) {
        throw new Error('APK redirect hop limit exceeded');
      }
      let nextUrl;
      try {
        nextUrl = new URL(location, currentUrl).toString();
      } catch {
        throw new Error('Invalid APK redirect Location');
      }
      if (!isAllowedReleaseAssetUrl(nextUrl, overrideOrigin)) {
        throw new Error('Redirected release URL failed allowlist check');
      }
      const nextOrigin = new URL(nextUrl).origin;
      if (nextOrigin !== currentOrigin) {
        delete currentHeaders.Authorization;
        delete currentHeaders.authorization;
      }
      currentOrigin = nextOrigin;
      currentUrl = nextUrl;
      continue;
    }

    return { res, finalUrl: currentUrl };
  }

  throw new Error('APK redirect hop limit exceeded');
}

async function fetchLatestReleaseMetadata(
  cfg,
  releaseApiUrl,
  overrideOrigin,
  fetchImpl,
  githubToken,
  timeoutMs
) {
  let parsedApiUrl;
  try {
    parsedApiUrl = new URL(releaseApiUrl);
  } catch {
    throw new Error('Invalid release API URL');
  }
  if (parsedApiUrl.protocol !== 'https:' && parsedApiUrl.protocol !== 'http:') {
    throw new Error('Unsupported release API protocol');
  }

  const headers = {
    'User-Agent': `StrictAI-Server/${SERVER_VERSION}`,
    Accept: 'application/vnd.github+json'
  };
  if (githubToken) {
    headers.Authorization = `Bearer ${githubToken}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const { res: releaseRes } = await fetchWithValidatedRedirects(releaseApiUrl, {
      fetchImpl,
      method: 'GET',
      headers,
      signal: controller.signal,
      overrideOrigin
    });
    if (!releaseRes || !releaseRes.ok) {
      throw new Error(`Release API HTTP ${releaseRes ? releaseRes.status : 'unknown'}`);
    }
    const releaseJson = await releaseRes.json();
    const asset = selectReleaseAsset(cfg, releaseJson);
    if (!asset || !isAllowedReleaseAssetUrl(asset.browser_download_url, overrideOrigin)) {
      throw new Error(`No valid ${cfg.kind.toUpperCase()} release asset found`);
    }

    const rawSize = Number(asset.size);
    return {
      releaseApiUrl,
      assetUrl: asset.browser_download_url,
      assetName: asset.name,
      tagName: sanitizeHeaderToken(releaseJson.tag_name, 'latest'),
      size: Number.isFinite(rawSize) && rawSize > 0 ? rawSize : null,
      fetchedAtMs: Date.now()
    };
  } finally {
    clearTimeout(timer);
  }
}

async function handleReleaseArtifactDownload(req, res, cfg, serverOptions = {}, stores = {}) {
  const { upstashStore = null } = stores;
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(
      405,
      applySecurityHeaders(
        {
          Allow: 'GET, HEAD',
          'Content-Type': 'text/plain; charset=utf-8'
        },
        res
      )
    );
    res.end('Method Not Allowed');
    return;
  }

  const sendBody = method === 'GET';

  // Priority 1: Local artifact in ROOT_DIR/dist (or serverOptions.distDir in tests)
  const localFile = findLocalReleaseFile(cfg, serverOptions);
  if (localFile) {
    const localHeaders = {
      'Content-Type': cfg.contentType,
      'Content-Disposition': `attachment; filename="${cfg.filename}"`,
      'Content-Length': String(localFile.size),
      'X-Content-Type-Options': 'nosniff',
      [`${cfg.headerPrefix}-Source`]: 'local',
      'Cache-Control': 'public, max-age=300'
    };
    res.writeHead(200, applySecurityHeaders(localHeaders, res));
    if (!sendBody) {
      res.end();
      return;
    }
    recordServerArtifactDownloadStarted(cfg, upstashStore);
    const stream = fs.createReadStream(localFile.realPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        sendArtifactUnavailableFallback(req, res, cfg, true);
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
    return;
  }

  // Priority 2: GitHub Releases Proxy + 15-min Metadata Cache
  const rawReleaseApiUrl = readEnvValue(serverOptions.envOverrides, cfg.envApiUrlKey);
  const releaseApiUrl =
    typeof rawReleaseApiUrl === 'string' && rawReleaseApiUrl.trim()
      ? rawReleaseApiUrl.trim()
      : DEFAULT_APK_RELEASE_API_URL;
  const overrideOrigin = parseOverrideOrigin(releaseApiUrl);
  const usingCustomFetchImpl = typeof serverOptions.fetchImpl === 'function';
  const fetchImpl = usingCustomFetchImpl ? serverOptions.fetchImpl : globalThis.fetch;
  const githubToken = String(readEnvValue(serverOptions.envOverrides, 'GITHUB_TOKEN') || '').trim();
  const timeoutMs =
    Number.isFinite(serverOptions.apkFetchTimeoutMs) && serverOptions.apkFetchTimeoutMs > 0
      ? serverOptions.apkFetchTimeoutMs
      : APK_FETCH_TIMEOUT_MS;
  const streamIdleTimeoutMs =
    Number.isFinite(serverOptions.apkStreamIdleTimeoutMs) && serverOptions.apkStreamIdleTimeoutMs > 0
      ? serverOptions.apkStreamIdleTimeoutMs
      : APK_STREAM_IDLE_TIMEOUT_MS;

  if (typeof fetchImpl !== 'function') {
    sendArtifactUnavailableFallback(req, res, cfg, sendBody);
    return;
  }

  const nowMs = Date.now();
  let cacheStatus = 'MISS';
  let meta = null;
  const cached = releaseArtifactCache[cfg.kind];

  try {
    if (
      cached &&
      cached.releaseApiUrl === releaseApiUrl &&
      nowMs - cached.fetchedAtMs < APK_CACHE_TTL_MS &&
      isAllowedReleaseAssetUrl(cached.assetUrl, overrideOrigin)
    ) {
      meta = cached;
      cacheStatus = 'HIT';
    } else {
      meta = await fetchLatestReleaseMetadata(
        cfg,
        releaseApiUrl,
        overrideOrigin,
        fetchImpl,
        githubToken,
        timeoutMs
      );
    }

    const assetController = new AbortController();
    const assetTimer = setTimeout(() => assetController.abort(), timeoutMs);
    if (typeof assetTimer.unref === 'function') assetTimer.unref();

    let assetRes;
    let finalAssetUrl;
    try {
      const fetched = await fetchWithValidatedRedirects(meta.assetUrl, {
        fetchImpl,
        method: 'GET',
        signal: assetController.signal,
        overrideOrigin,
        headers: {
          'User-Agent': `StrictAI-Server/${SERVER_VERSION}`,
          Accept: 'application/octet-stream'
        }
      });
      assetRes = fetched.res;
      finalAssetUrl = fetched.finalUrl;
    } finally {
      clearTimeout(assetTimer);
    }

    if (!assetRes || !assetRes.ok) {
      throw new Error(`Asset fetch HTTP ${assetRes ? assetRes.status : 'unknown'}`);
    }

    if (!isAllowedReleaseAssetUrl(finalAssetUrl, overrideOrigin)) {
      if (assetRes.body && typeof assetRes.body.cancel === 'function') {
        assetRes.body.cancel().catch(() => {});
      }
      throw new Error('Redirected release asset URL failed allowlist check');
    }

    if (!usingCustomFetchImpl && assetRes.url && !isAllowedReleaseAssetUrl(assetRes.url, overrideOrigin)) {
      if (assetRes.body && typeof assetRes.body.cancel === 'function') {
        assetRes.body.cancel().catch(() => {});
      }
      throw new Error('Redirected release asset URL failed allowlist check');
    }

    if (cacheStatus === 'MISS') {
      releaseArtifactCache[cfg.kind] = meta;
    }

    const upstreamLen =
      assetRes.headers && typeof assetRes.headers.get === 'function'
        ? assetRes.headers.get('content-length')
        : null;
    const contentLength =
      upstreamLen && /^\d+$/.test(upstreamLen.trim())
        ? upstreamLen.trim()
        : meta.size
          ? String(meta.size)
          : null;

    const proxyHeaders = {
      'Content-Type': cfg.contentType,
      'Content-Disposition': `attachment; filename="${cfg.filename}"`,
      'X-Content-Type-Options': 'nosniff',
      [`${cfg.headerPrefix}-Source`]: 'github-release',
      [`${cfg.headerPrefix}-Version`]: meta.tagName,
      [`${cfg.headerPrefix}-Cache`]: cacheStatus,
      'Cache-Control': 'private, max-age=300'
    };
    if (contentLength) {
      proxyHeaders['Content-Length'] = contentLength;
    }

    if (!sendBody) {
      if (assetRes.body && typeof assetRes.body.cancel === 'function') {
        assetRes.body.cancel().catch(() => {});
      }
      res.writeHead(200, applySecurityHeaders(proxyHeaders, res));
      res.end();
      return;
    }

    recordServerArtifactDownloadStarted(cfg, upstashStore);

    if (assetRes.body) {
      const nodeStream = Readable.fromWeb(assetRes.body);
      res.writeHead(200, applySecurityHeaders(proxyHeaders, res));
      let streamTimer = null;
      const clearStreamTimer = () => {
        if (streamTimer) {
          clearTimeout(streamTimer);
          streamTimer = null;
        }
      };
      const resetStreamTimer = () => {
        clearStreamTimer();
        streamTimer = setTimeout(() => {
          if (!nodeStream.destroyed) nodeStream.destroy(new Error('Release stream idle timeout'));
          if (!res.destroyed) res.destroy();
        }, streamIdleTimeoutMs);
        if (typeof streamTimer.unref === 'function') streamTimer.unref();
      };
      resetStreamTimer();
      nodeStream.on('data', resetStreamTimer);
      nodeStream.on('end', clearStreamTimer);
      nodeStream.on('close', clearStreamTimer);
      nodeStream.on('error', () => {
        clearStreamTimer();
        if (!res.destroyed) res.destroy();
      });
      res.on('close', () => {
        clearStreamTimer();
        if (!nodeStream.destroyed) nodeStream.destroy();
      });
      nodeStream.pipe(res);
      return;
    }

    const fallbackBuf = Buffer.from(await assetRes.arrayBuffer());
    if (!proxyHeaders['Content-Length']) {
      proxyHeaders['Content-Length'] = String(fallbackBuf.length);
    }
    res.writeHead(200, applySecurityHeaders(proxyHeaders, res));
    res.end(fallbackBuf);
  } catch (err) {
    releaseArtifactCache[cfg.kind] = null;
    console.warn(`[strictai-server] ${cfg.kind.toUpperCase()} download fallback:`, err?.name || 'Error', err?.message || '');
    if (!res.headersSent) {
      sendArtifactUnavailableFallback(req, res, cfg, sendBody);
    } else if (!res.destroyed) {
      res.destroy();
    }
  }
}

function handleStaticRequest(req, res, rawPathname, decodedPathname) {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(
      405,
      applySecurityHeaders(
        {
          Allow: 'GET, HEAD',
          'Content-Type': 'text/plain; charset=utf-8'
        },
        res
      )
    );
    res.end('Method Not Allowed');
    return;
  }

  const sendBody = method === 'GET';

  if (isBlockedPath(rawPathname, decodedPathname)) {
    sendText(res, 403, 'Forbidden', sendBody);
    return;
  }

  let relPosix = 'index.html';
  if (decodedPathname === '/' || decodedPathname === '/index.html') {
    relPosix = 'index.html';
  } else if (decodedPathname === '/app/') {
    relPosix = 'app/index.html';
  } else if (decodedPathname === '/ios' || decodedPathname === '/ios.html') {
    relPosix = 'ios.html';
  } else if (decodedPathname === '/offer' || decodedPathname === '/offer.html') {
    relPosix = 'offer.html';
  } else if (decodedPathname === '/privacy' || decodedPathname === '/privacy.html') {
    relPosix = 'privacy.html';
  } else if (decodedPathname === '/admin' || decodedPathname === '/admin.html') {
    relPosix = 'admin.html';
  } else {
    relPosix = decodedPathname.replace(/^\/+/, '');
  }

  if (!isAllowedPublicPath(relPosix)) {
    sendText(res, 404, 'Not Found', sendBody);
    return;
  }

  const fullPath = path.resolve(ROOT_DIR, relPosix);
  if (!fullPath.startsWith(ROOT_DIR + path.sep)) {
    sendText(res, 403, 'Forbidden', sendBody);
    return;
  }

  let stat;
  let realPath;
  try {
    realPath = fs.realpathSync(fullPath);
    if (!realPath.startsWith(REAL_ROOT_DIR + path.sep)) {
      sendText(res, 403, 'Forbidden', sendBody);
      return;
    }
    stat = fs.statSync(realPath);
  } catch {
    sendText(res, 404, 'Not Found', sendBody);
    return;
  }

  if (!stat.isFile()) {
    sendText(res, 404, 'Not Found', sendBody);
    return;
  }

  const ext = path.extname(realPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = resolveCacheControl(relPosix, ext);

  const responseHeaders = {
    'Content-Type': contentType,
    'Content-Length': String(stat.size),
    'Cache-Control': cacheControl
  };
  if (relPosix === 'admin.html') {
    responseHeaders['X-Robots-Tag'] = 'noindex, nofollow';
  }

  res.writeHead(200, applySecurityHeaders(responseHeaders, res));

  if (!sendBody) {
    res.end();
    return;
  }

  const stream = fs.createReadStream(realPath);
  stream.on('error', () => {
    if (!res.headersSent) {
      sendText(res, 500, 'Internal Server Error');
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}

export function createAppServer(options = {}) {
  const serverOptions = isPlainObject(options) ? options : {};
  const envSource = buildEnvSource(serverOptions.envOverrides);
  const upstashStore =
    serverOptions.store || createUpstashStore(envSource, { fetchImpl: serverOptions.fetchImpl });
  const rateLimitKV =
    serverOptions.rateLimitKV ||
    createUpstashRateLimitKV(envSource, { fetchImpl: serverOptions.fetchImpl });
  const kbEngine = serverOptions.kbEngine || getKbEngine();
  const stores = { upstashStore, rateLimitKV, kbEngine };

  const server = http.createServer(async (req, res) => {
    try {
      const address = server.address();
      const boundPort = address && typeof address === 'object' ? address.port : PORT;
      const rawUrl = req.url || '/';
      const parsedUrl = new URL(rawUrl, `http://127.0.0.1:${boundPort}`);
      const rawPathname = parsedUrl.pathname;

      let decodedPathname;
      try {
        decodedPathname = decodeURIComponent(rawPathname);
      } catch {
        sendText(res, 400, 'Bad Request');
        return;
      }

      RESPONSE_PATHNAME_MAP.set(res, decodedPathname);

      const method = (req.method || 'GET').toUpperCase();

      if (decodedPathname === '/health' && (method === 'GET' || method === 'HEAD')) {
        sendJson(
          res,
          200,
          {
            ok: true,
            service: 'strictai',
            version: SERVER_VERSION,
            gateway: '3-echelon',
            render: Boolean(readEnvValue(serverOptions.envOverrides, 'RENDER')),
            storage: getStorageHealth(upstashStore)
          },
          method === 'GET'
        );
        return;
      }

      if (decodedPathname === '/app' && (method === 'GET' || method === 'HEAD')) {
        const qs = parsedUrl.search || '';
        res.writeHead(
          301,
          applySecurityHeaders(
            {
              Location: `/app/${qs}`,
              'Cache-Control': 'no-cache'
            },
            res
          )
        );
        res.end();
        return;
      }

      if (!(await checkUnifiedApiRateLimit(req, res, decodedPathname, boundPort, serverOptions, stores))) {
        return;
      }

      if (decodedPathname === '/download/strictai.apk') {
        await handleReleaseArtifactDownload(req, res, APK_ARTIFACT_CONFIG, serverOptions, stores);
        return;
      }

      if (decodedPathname === '/download/strictai.ipa') {
        await handleReleaseArtifactDownload(req, res, IPA_ARTIFACT_CONFIG, serverOptions, stores);
        return;
      }

      if (decodedPathname === '/api/tutor') {
        await handleApiTutor(req, res, boundPort, serverOptions, stores);
        return;
      }

      if (decodedPathname === '/api/tutor/photo') {
        await handleApiTutorPhoto(req, res, boundPort, serverOptions, stores);
        return;
      }

      if (decodedPathname === '/api/payments/create-invoice') {
        await handleApiCreateInvoice(req, res, boundPort, serverOptions, stores);
        return;
      }

      if (decodedPathname === '/api/payments/order-status') {
        await handleApiOrderStatus(req, res, boundPort, serverOptions, stores);
        return;
      }

      if (
        decodedPathname === '/api/payments/webhook' ||
        decodedPathname === '/api/payments/monobank/webhook'
      ) {
        await handleApiMonobankWebhook(req, res, boundPort, serverOptions, stores);
        return;
      }

      if (decodedPathname === '/api/telemetry') {
        await handleApiTelemetry(req, res, boundPort, serverOptions, stores);
        return;
      }

      if (decodedPathname === '/api/telemetry/summary') {
        await handleApiTelemetrySummary(req, res, serverOptions, stores);
        return;
      }

      if (decodedPathname === '/api/kb/catalog') {
        handleApiKbCatalog(req, res, parsedUrl, boundPort, serverOptions, stores);
        return;
      }

      if (decodedPathname.startsWith('/api/kb/method/')) {
        handleApiKbMethod(req, res, rawPathname, decodedPathname, boundPort, serverOptions, stores);
        return;
      }

      if (decodedPathname === '/api/public-stats') {
        await handleApiPublicStats(req, res, boundPort, serverOptions, stores);
        return;
      }

      handleStaticRequest(req, res, rawPathname, decodedPathname);
    } catch (err) {
      console.error('[strictai-server] Unhandled request error:', err);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: 'internal_server_error' });
      } else {
        res.destroy();
      }
    }
  });

  return server;
}

const isMainEntry =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainEntry) {
  const server = createAppServer();
  server.listen(PORT, HOST, () => {
    console.log(`[strictai] Server listening on http://${HOST}:${PORT}`);
  });

  const shutdown = (signal) => {
    console.log(`[strictai] Received ${signal}, shutting down...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
