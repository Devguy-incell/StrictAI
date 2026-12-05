import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { handleTutorRequest, isOriginAllowed } from './worker/llm-proxy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const REAL_ROOT_DIR = fs.realpathSync(ROOT_DIR);

const PORT = Number(process.env.PORT) || 8080;
const HOST = '0.0.0.0';
const SERVER_VERSION = '3.3.0';
const MAX_BODY_BYTES = 65536;
const TELEMETRY_MAX_BODY_BYTES = 16384;
const TELEMETRY_MAX_BATCH_EVENTS = 50;
const TELEMETRY_RATE_LIMIT_MAX = 120;
const TELEMETRY_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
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
  "frame-ancestors 'none'"
].join('; ');

const SECURITY_HEADERS = Object.freeze({
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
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
  'offer.html',
  'privacy.html',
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
  'app/assets/strictpass/'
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
  'docs',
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
  'pricing_toggle',
  'app_boot',
  'onboarding_complete',
  'legal_consent_accepted',
  'tutor_message_sent',
  'tutor_fallback_used',
  'nmt_exam_started',
  'nmt_exam_finished',
  'anticheat_violation',
  'strictpass_viewed',
  'strictpass_order_created',
  'client_error',
  'api_cold_start_ms'
]);

const ALLOWED_TELEMETRY_PLATFORMS = new Set([
  'web_landing',
  'web_pwa',
  'android_apk'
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
      android_apk: 0
    },
    coldStartSumMs: 0,
    coldStartCount: 0,
    clientErrors: new Map(),
    rateLimits: new Map(),
    aiGateway: {
      total: 0,
      liveOk: 0,
      echelon1Blocks: 0,
      echelon2Blocks: 0,
      fallbacks: 0,
      latencySumMs: 0
    }
  };
}

let telemetryStore = createEmptyTelemetryStore();

export function resetTelemetryStore() {
  telemetryStore = createEmptyTelemetryStore();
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

function buildWorkerEnv(port = PORT, envOverrides = {}) {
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
    DEMO_DAILY_LIMIT: readEnvValue(envOverrides, 'DEMO_DAILY_LIMIT') || '25',
    ALLOW_CLIENT_TIER_HINT: readEnvValue(envOverrides, 'ALLOW_CLIENT_TIER_HINT') === 'true' ? 'true' : 'false',
    FIREBASE_PROJECT_ID: readEnvValue(envOverrides, 'FIREBASE_PROJECT_ID') || 'stirctai',
    ALLOWED_ORIGINS: Array.from(origins).join(',')
  };
}

function applySecurityHeaders(headersObj = {}) {
  const merged = { ...SECURITY_HEADERS };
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
    applySecurityHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    })
  );
  res.end(sendBody ? body : undefined);
}

function sendText(res, statusCode, text, sendBody = true, extraHeaders = {}) {
  res.writeHead(
    statusCode,
    applySecurityHeaders({
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    })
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

function checkTelemetryRateLimit(ip, nowMs = Date.now()) {
  const map = telemetryStore.rateLimits;
  if (map.size >= MAX_RATE_LIMIT_IPS) {
    for (const [key, entry] of map.entries()) {
      if (nowMs - entry.windowStart >= TELEMETRY_RATE_LIMIT_WINDOW_MS) {
        map.delete(key);
      }
    }
    if (map.size >= MAX_RATE_LIMIT_IPS) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
  }

  const existing = map.get(ip);
  if (!existing || nowMs - existing.windowStart >= TELEMETRY_RATE_LIMIT_WINDOW_MS) {
    map.set(ip, { count: 1, windowStart: nowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= TELEMETRY_RATE_LIMIT_MAX) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((existing.windowStart + TELEMETRY_RATE_LIMIT_WINDOW_MS - nowMs) / 1000)
    );
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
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

async function handleApiTutor(req, res, boundPort, options = {}) {
  const method = (req.method || 'GET').toUpperCase();
  let bodyBuf = null;
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    try {
      bodyBuf = await readRequestBody(req, MAX_BODY_BYTES);
    } catch (err) {
      if (err && err.code === 'PAYLOAD_TOO_LARGE') {
        if (method === 'POST') {
          telemetryStore.aiGateway.total += 1;
          telemetryStore.aiGateway.echelon1Blocks += 1;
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

  const headers = new Headers();
  for (const [key, val] of Object.entries(req.headers)) {
    if (key.toLowerCase() === 'cf-connecting-ip') continue;
    if (typeof val === 'string') {
      headers.set(key, val);
    } else if (Array.isArray(val)) {
      headers.set(key, val.join(', '));
    }
  }
  headers.set('x-forwarded-for', extractClientIp(req, options.envOverrides));

  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = typeof protoHeader === 'string' && protoHeader.trim()
    ? protoHeader.split(',')[0].trim()
    : 'http';
  const host = req.headers.host || `127.0.0.1:${boundPort}`;
  const requestUrl = `${proto}://${host}${req.url || '/api/tutor'}`;

  const webReq = new Request(requestUrl, {
    method,
    headers,
    body: bodyBuf && bodyBuf.length > 0 ? bodyBuf : undefined
  });

  const startMs = Date.now();
  const tutorOptions = typeof options.fetchImpl === 'function' ? { fetchImpl: options.fetchImpl } : undefined;
  const webRes = await handleTutorRequest(webReq, buildWorkerEnv(boundPort, options.envOverrides), tutorOptions);
  const latencyMs = Date.now() - startMs;

  const gatewayHeaders = {};
  webRes.headers.forEach((val, key) => {
    gatewayHeaders[key] = val;
  });

  const arrBuf = await webRes.arrayBuffer();

  if (method === 'POST' && arrBuf.byteLength > 0) {
    const ct = webRes.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      try {
        const parsed = JSON.parse(Buffer.from(arrBuf).toString('utf8'));
        const gw = telemetryStore.aiGateway;
        gw.total += 1;
        gw.latencySumMs += latencyMs;
        if (parsed && parsed.ok === true && !parsed.fallback && !parsed.blocked) {
          gw.liveOk += 1;
        } else if (parsed && parsed.fallback === true) {
          gw.fallbacks += 1;
        } else if (parsed && parsed.blocked === true && parsed.echelon === 1) {
          gw.echelon1Blocks += 1;
        } else if (parsed && parsed.blocked === true && parsed.echelon === 2) {
          gw.echelon2Blocks += 1;
        }
      } catch {
        // Ignore unparseable JSON bodies when recording gateway metrics.
      }
    }
  }

  res.writeHead(webRes.status, applySecurityHeaders(gatewayHeaders));
  res.end(arrBuf.byteLength > 0 ? Buffer.from(arrBuf) : undefined);
}

async function handleApiTelemetry(req, res, boundPort, options = {}) {
  const workerEnv = buildWorkerEnv(boundPort, options.envOverrides);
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
      applySecurityHeaders({
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id, Authorization, X-Firebase-Auth, X-Firebase-Token',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin'
      })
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

  const ip = extractClientIp(req, options.envOverrides);
  const rateCheck = checkTelemetryRateLimit(ip);
  if (!rateCheck.allowed) {
    sendJson(
      res,
      429,
      { ok: false, error: 'rate_limit_exceeded' },
      true,
      { 'Retry-After': String(rateCheck.retryAfterSec), ...corsHeaders }
    );
    return;
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(bodyBuf.toString('utf8'));
  } catch {
    sendJson(res, 400, { ok: false, error: 'invalid_json' }, true, corsHeaders);
    return;
  }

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

  const batchPlatformCounts = { web_landing: 0, web_pwa: 0, android_apk: 0 };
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

function handleApiTelemetrySummary(req, res, options = {}) {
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

  if (!expectedKey) {
    sendJson(res, 403, { ok: false, error: 'admin_telemetry_unconfigured' }, sendBody);
    return;
  }
  if (!providedKey) {
    sendJson(res, 401, { ok: false, error: 'missing_admin_key' }, sendBody);
    return;
  }
  if (!constantTimeKeyMatch(expectedKey, providedKey)) {
    sendJson(res, 403, { ok: false, error: 'invalid_admin_key' }, sendBody);
    return;
  }

  const f = telemetryStore.funnel;
  const roundPct = (num, den) => (den > 0 ? Math.round((num / den) * 10000) / 100 : 0);
  const conversions = {
    landingToAppPct: roundPct(f.cta_open_app, f.landing_view),
    bootToOnboardingPct: roundPct(f.onboarding_complete, f.app_boot),
    strictpassToOrderPct: roundPct(f.strictpass_order_created, f.strictpass_viewed),
    nmtCompletionPct: roundPct(f.nmt_exam_finished, f.nmt_exam_started)
  };

  const topClientErrors = Array.from(telemetryStore.clientErrors.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const gw = telemetryStore.aiGateway;
  const summary = {
    ok: true,
    version: SERVER_VERSION,
    uptimeSec: Math.floor((Date.now() - telemetryStore.startedAtMs) / 1000),
    uniqueSessions: telemetryStore.sessions.size,
    totalEvents: telemetryStore.totalEvents,
    funnel: { ...f },
    conversions,
    platforms: { ...telemetryStore.platforms },
    aiGateway: {
      total: gw.total,
      liveOk: gw.liveOk,
      echelon1Blocks: gw.echelon1Blocks,
      echelon2Blocks: gw.echelon2Blocks,
      fallbacks: gw.fallbacks,
      avgLatencyMs: gw.total > 0 ? Math.round(gw.latencySumMs / gw.total) : 0
    },
    coldStartAvgMs: telemetryStore.coldStartCount > 0
      ? Math.round(telemetryStore.coldStartSumMs / telemetryStore.coldStartCount)
      : 0,
    topClientErrors
  };

  sendJson(res, 200, summary, sendBody);
}

function handleStaticRequest(req, res, rawPathname, decodedPathname) {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(
      405,
      applySecurityHeaders({
        Allow: 'GET, HEAD',
        'Content-Type': 'text/plain; charset=utf-8'
      })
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
  } else if (decodedPathname === '/offer' || decodedPathname === '/offer.html') {
    relPosix = 'offer.html';
  } else if (decodedPathname === '/privacy' || decodedPathname === '/privacy.html') {
    relPosix = 'privacy.html';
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

  res.writeHead(
    200,
    applySecurityHeaders({
      'Content-Type': contentType,
      'Content-Length': String(stat.size),
      'Cache-Control': cacheControl
    })
  );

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
            render: Boolean(readEnvValue(serverOptions.envOverrides, 'RENDER'))
          },
          method === 'GET'
        );
        return;
      }

      if (decodedPathname === '/app' && (method === 'GET' || method === 'HEAD')) {
        const qs = parsedUrl.search || '';
        res.writeHead(
          301,
          applySecurityHeaders({
            Location: `/app/${qs}`,
            'Cache-Control': 'no-cache'
          })
        );
        res.end();
        return;
      }

      if (decodedPathname === '/api/tutor') {
        await handleApiTutor(req, res, boundPort, serverOptions);
        return;
      }

      if (decodedPathname === '/api/telemetry') {
        await handleApiTelemetry(req, res, boundPort, serverOptions);
        return;
      }

      if (decodedPathname === '/api/telemetry/summary') {
        handleApiTelemetrySummary(req, res, serverOptions);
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
