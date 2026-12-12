/**
 * StrictAI Monobank Acquiring Payments & Webhook Entitlement Engine
 *
 * Server-canonical 18-SKU StrictPass pricing matrix, ECDSA P-256 SHA-256
 * webhook verification, Firebase ID token authentication, Upstash idempotency,
 * and Firestore REST Admin entitlement activation.
 *
 * Zero external dependencies. Zero emojis. Node 20+ ESM module.
 */

import crypto from 'node:crypto';
import * as llmProxy from './llm-proxy.js';
import { createUpstashStore } from './upstash-store.js';

const { isOriginAllowed, safeParseJson } = llmProxy;
export { safeParseJson };

export const STRICT_PASS_18_SKU_UAH = Object.freeze({
  individual: Object.freeze({
    basic: Object.freeze({ monthly: 749, season: 1699, annual: 5999 }),
    pro: Object.freeze({ monthly: 1099, season: 2399, annual: 8799 }),
    max: Object.freeze({ monthly: 1599, season: 3599, annual: 13299 })
  }),
  family: Object.freeze({
    basic: Object.freeze({ monthly: 1399, season: 3199, annual: 11299 }),
    pro: Object.freeze({ monthly: 2049, season: 4499, annual: 16499 }),
    max: Object.freeze({ monthly: 2999, season: 6799, annual: 24999 })
  })
});

const MONOBANK_API_BASE = 'https://api.monobank.ua';
const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FIRESTORE_SCOPE =
  'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit';

const MAX_PAYMENT_BODY_BYTES = 16384;
const MAX_WEBHOOK_BODY_BYTES = 65536;
const UPSTREAM_TIMEOUT_MS = 10000;
const PUBKEY_CACHE_TTL_MS = 60 * 60 * 1000;
const PUBKEY_FORCE_REFRESH_COOLDOWN_MS = 60 * 1000;
const VALID_UID_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;

const MONOBANK_PUBKEY_CACHE = new Map();
const MONOBANK_PUBKEY_REFRESH_TS = new Map();
let defaultMemoryStore = null;

function getDefaultMemoryStore() {
  if (!defaultMemoryStore) {
    defaultMemoryStore = createUpstashStore({});
  }
  return defaultMemoryStore;
}

/**
 * Resets cached Monobank public keys and in-memory fallback store (for tests).
 */
export function resetMonobankCaches() {
  MONOBANK_PUBKEY_CACHE.clear();
  MONOBANK_PUBKEY_REFRESH_TS.clear();
  defaultMemoryStore = null;
}

function hasOwn(obj, key) {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Resolves exact server-side UAH amount for a StrictPass SKU.
 * Returns integer UAH or null when any SKU dimension is invalid.
 */
export function getServerExpectedAmountUah(tier, seatType, billingCycle) {
  if (
    typeof tier !== 'string' ||
    typeof seatType !== 'string' ||
    typeof billingCycle !== 'string'
  ) {
    return null;
  }
  const normSeat = seatType.trim().toLowerCase();
  const normTier = tier.trim().toLowerCase();
  const normCycle = billingCycle.trim().toLowerCase();

  if (!hasOwn(STRICT_PASS_18_SKU_UAH, normSeat)) return null;
  const seatTable = STRICT_PASS_18_SKU_UAH[normSeat];
  if (!hasOwn(seatTable, normTier)) return null;
  const tierTable = seatTable[normTier];
  if (!hasOwn(tierTable, normCycle)) return null;

  const amount = tierTable[normCycle];
  return typeof amount === 'number' && Number.isInteger(amount) && amount > 0 ? amount : null;
}

function resolveFetch(env = {}, options = {}) {
  if (typeof options?.fetchImpl === 'function') return options.fetchImpl;
  if (typeof env?.fetchImpl === 'function') return env.fetchImpl;
  if (typeof env?.FETCH_IMPL === 'function') return env.FETCH_IMPL;
  if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis);
  return null;
}

function resolveStore(env = {}, options = {}, fetchImpl = null) {
  if (options?.store && typeof options.store === 'object') {
    return options.store;
  }
  const hasUpstash =
    typeof env?.UPSTASH_REDIS_REST_URL === 'string' &&
    env.UPSTASH_REDIS_REST_URL.trim() &&
    typeof env?.UPSTASH_REDIS_REST_TOKEN === 'string' &&
    env.UPSTASH_REDIS_REST_TOKEN.trim();
  if (hasUpstash) {
    return createUpstashStore(env, { fetchImpl });
  }
  return getDefaultMemoryStore();
}

function canonicalizeOrigin(rawOrigin) {
  if (typeof rawOrigin !== 'string') return null;
  const trimmed = rawOrigin.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '*') return null;
  if (/[\s?#@]/.test(trimmed)) return null;
  const match = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/]+)$/);
  if (!match) return null;
  return `${match[1].toLowerCase()}://${match[2].toLowerCase()}`;
}

function buildResponseHeaders(allowedOrigin, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    ...extraHeaders
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }
  return headers;
}

function jsonResponse(body, status, allowedOrigin = null, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildResponseHeaders(allowedOrigin, extraHeaders)
  });
}

function isValidUid(uid) {
  if (typeof uid !== 'string') return false;
  const trimmed = uid.trim();
  if (!VALID_UID_REGEX.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  return lower !== 'anon' && lower !== 'anonymous' && lower !== 'null' && lower !== 'undefined';
}

function extractAuthToken(request) {
  const authHeader = request.headers.get('Authorization');
  if (authHeader !== null) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return {
      headerPresent: true,
      token: match ? match[1].trim() : ''
    };
  }
  const fbHeader = request.headers.get('X-Firebase-Auth') || request.headers.get('X-Firebase-Token');
  if (fbHeader !== null) {
    return {
      headerPresent: true,
      token: fbHeader.trim()
    };
  }
  return {
    headerPresent: false,
    token: ''
  };
}

function decodeBase64Strict(rawBase64) {
  if (typeof rawBase64 !== 'string') return null;
  const compact = rawBase64.trim().replace(/\s+/g, '');
  if (!compact || compact.length % 4 === 1) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return null;
  const mod = compact.length % 4;
  const padded = mod > 0 ? compact + '='.repeat(4 - mod) : compact;
  try {
    const buf = Buffer.from(padded, 'base64');
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

function decodeBase64UrlToBytes(b64url) {
  if (typeof b64url !== 'string' || !b64url) return null;
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const mod = b64.length % 4;
  if (mod === 1) return null;
  if (mod > 0) b64 += '='.repeat(4 - mod);
  try {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  } catch {
    return null;
  }
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function peekUnverifiedJwtUid(token) {
  if (typeof token !== 'string') return '';
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[1]) return '';
  const payloadBytes = decodeBase64UrlToBytes(parts[1]);
  if (!payloadBytes) return '';
  const claimsParsed = safeParseJson(new TextDecoder().decode(payloadBytes), { maxDepth: 8, maxKeys: 64 });
  if (!claimsParsed.ok || !claimsParsed.value) return '';
  const claims = claimsParsed.value;
  const uid = claims?.sub || claims?.user_id;
  return typeof uid === 'string' && isValidUid(uid) ? uid.trim() : '';
}

function isValidP256KeyObj(keyObj) {
  return Boolean(
    keyObj &&
    keyObj.asymmetricKeyType === 'ec' &&
    keyObj.asymmetricKeyDetails?.namedCurve === 'prime256v1'
  );
}

function resolvePublicKeyObject(publicKeyPemOrBase64) {
  if (typeof publicKeyPemOrBase64 !== 'string') return null;
  const trimmed = publicKeyPemOrBase64.trim();
  if (!trimmed) return null;

  try {
    if (trimmed.includes('-----BEGIN')) {
      const normalizedPem = trimmed.replace(/\\n/g, '\n');
      const keyObj = crypto.createPublicKey({ key: normalizedPem, format: 'pem' });
      return isValidP256KeyObj(keyObj) ? keyObj : null;
    }

    const decodedBuf = decodeBase64Strict(trimmed);
    if (!decodedBuf) return null;

    const asUtf8 = decodedBuf.toString('utf8').trim();
    if (asUtf8.includes('-----BEGIN')) {
      const normalizedPem = asUtf8.replace(/\\n/g, '\n');
      const keyObj = crypto.createPublicKey({ key: normalizedPem, format: 'pem' });
      return isValidP256KeyObj(keyObj) ? keyObj : null;
    }

    const derKeyObj = crypto.createPublicKey({ key: decodedBuf, format: 'der', type: 'spki' });
    return isValidP256KeyObj(derKeyObj) ? derKeyObj : null;
  } catch {
    return null;
  }
}

/**
 * Verifies Monobank ECDSA P-256 SHA-256 webhook signature (`X-Sign`).
 * Accepts raw PEM or base64-encoded PEM from Monobank `/api/merchant/pubkey`.
 * Always returns boolean safely without throwing on malformed inputs.
 */
export function verifyMonobankSignature(rawBodyBufferOrString, xSignBase64, publicKeyPemOrBase64) {
  try {
    if (rawBodyBufferOrString === null || rawBodyBufferOrString === undefined) return false;
    const sigBuf = decodeBase64Strict(xSignBase64);
    if (!sigBuf) return false;

    const keyObj = resolvePublicKeyObject(publicKeyPemOrBase64);
    if (!keyObj) return false;

    const bodyBuf = Buffer.isBuffer(rawBodyBufferOrString)
      ? rawBodyBufferOrString
      : rawBodyBufferOrString instanceof Uint8Array
        ? Buffer.from(rawBodyBufferOrString)
        : Buffer.from(String(rawBodyBufferOrString), 'utf8');

    const verifier = crypto.createVerify('SHA256');
    verifier.update(bodyBuf);
    verifier.end();
    return Boolean(verifier.verify(keyObj, sigBuf));
  } catch {
    return false;
  }
}

async function fetchWithTimeout(fetchImpl, url, init = {}, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  if (controller) {
    timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        // Ignore abort error
      }
    }, timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }
  try {
    return await fetchImpl(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {})
    });
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

async function verifyFirebaseIdTokenLocal(token, expectedUid, env = {}, context = {}) {
  if (typeof token !== 'string' || !token.trim()) return { valid: false };
  const trimmedToken = token.trim();
  const parts = trimmedToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return { valid: false };

  const headerBytes = decodeBase64UrlToBytes(parts[0]);
  const payloadBytes = decodeBase64UrlToBytes(parts[1]);
  const sigBytes = decodeBase64UrlToBytes(parts[2]);
  if (!headerBytes || !payloadBytes || !sigBytes) return { valid: false };

  const dec = new TextDecoder();
  const headerParsed = safeParseJson(dec.decode(headerBytes), { maxDepth: 4, maxKeys: 32 });
  const claimsParsed = safeParseJson(dec.decode(payloadBytes), { maxDepth: 8, maxKeys: 64 });
  if (!headerParsed.ok || !claimsParsed.ok) {
    return { valid: false };
  }
  const header = headerParsed.value;
  const claims = claimsParsed.value;

  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return { valid: false };
  }

  const tokenUid = claims?.sub || claims?.user_id;
  if (!claims || typeof tokenUid !== 'string' || !isValidUid(tokenUid)) {
    return { valid: false };
  }
  if (expectedUid && tokenUid !== expectedUid) {
    return { valid: false };
  }
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) {
    return { valid: false };
  }

  const projectId = typeof env?.FIREBASE_PROJECT_ID === 'string' ? env.FIREBASE_PROJECT_ID.trim() : '';
  if (projectId) {
    if (claims.aud !== projectId) return { valid: false };
    if (claims.iss !== `https://securetoken.google.com/${projectId}`) return { valid: false };
  }

  let jwks = null;
  if (typeof env?.FIREBASE_JWKS_JSON === 'string' && env.FIREBASE_JWKS_JSON.trim()) {
    const jwksParsed = safeParseJson(env.FIREBASE_JWKS_JSON, { maxDepth: 6, maxKeys: 120 });
    if (!jwksParsed.ok) {
      return { valid: false };
    }
    jwks = jwksParsed.value;
  } else if (projectId) {
    const fetchImpl = context?.fetchImpl || resolveFetch(env, context);
    if (!fetchImpl) return { valid: false };
    try {
      const jwksRes = await fetchWithTimeout(fetchImpl, GOOGLE_JWKS_URL, { method: 'GET' });
      if (!jwksRes || !jwksRes.ok) return { valid: false };
      jwks = await jwksRes.json();
    } catch {
      return { valid: false };
    }
  } else {
    return { valid: false };
  }

  const keys = Array.isArray(jwks?.keys) ? jwks.keys : [];
  const jwk = keys.find((k) => k && k.kid === header.kid);
  if (!jwk || !globalThis.crypto?.subtle) return { valid: false };

  try {
    const cryptoKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const isValid = await globalThis.crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      sigBytes,
      signingInput
    );
    if (!isValid) return { valid: false };
    return { valid: true, uid: tokenUid, claims };
  } catch {
    return { valid: false };
  }
}

async function verifyCallerFirebaseToken(token, bodyUid, env = {}, options = {}, fetchImpl = null) {
  if (typeof options?.verifyFirebaseToken === 'function') {
    try {
      const verified = await options.verifyFirebaseToken(token, bodyUid || undefined, env);
      if (verified === true) {
        return bodyUid ? { valid: true, uid: bodyUid, claims: {} } : { valid: false };
      }
      if (verified && typeof verified === 'object' && verified.valid !== false) {
        const verifiedUid = verified.uid || verified.claims?.sub || verified.claims?.user_id || bodyUid || '';
        if (bodyUid && verifiedUid && verifiedUid !== bodyUid) {
          return { valid: false, mismatch: true };
        }
        if (verified.valid === true || Boolean(verifiedUid)) {
          return {
            valid: true,
            uid: verifiedUid,
            claims: verified.claims && typeof verified.claims === 'object' ? verified.claims : {}
          };
        }
      }
      return { valid: false };
    } catch {
      return { valid: false };
    }
  }

  const candidateUid = bodyUid || peekUnverifiedJwtUid(token);
  if (!candidateUid) {
    return { valid: false };
  }

  if (typeof llmProxy.verifyFirebaseIdToken === 'function') {
    const res = await llmProxy.verifyFirebaseIdToken(token, candidateUid, env, { fetchImpl });
    if (res && res.valid === true) {
      if (bodyUid && res.uid && res.uid !== bodyUid) {
        return { valid: false, mismatch: true };
      }
      return res;
    }
    return { valid: false };
  }

  return verifyFirebaseIdTokenLocal(token, candidateUid, env, { fetchImpl });
}

function resolveRequestBaseUrl(request, env = {}) {
  const configured =
    (typeof env?.APP_BASE_URL === 'string' && env.APP_BASE_URL.trim()) ||
    (typeof env?.RENDER_EXTERNAL_URL === 'string' && env.RENDER_EXTERNAL_URL.trim()) ||
    '';
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  try {
    const parsed = new URL(request.url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return 'https://strictai.onrender.com';
  }
}

/**
 * Handles StrictPass invoice creation (`POST /api/payments/create-invoice`).
 * Computes canonical UAH price strictly on server and supports live Monobank
 * acquiring mode as well as sandbox mode when MONOBANK_TOKEN is unset.
 */
export async function handleCreateInvoice(request, env = {}, options = {}) {
  const origin = request.headers.get('Origin');
  const originPresent = origin !== null;
  const originAllowed = originPresent ? isOriginAllowed(origin, env) : false;
  const corsOrigin = originAllowed ? canonicalizeOrigin(origin) : null;

  if (originPresent && !originAllowed) {
    return jsonResponse({ ok: false, error: 'origin_not_allowed' }, 403, null);
  }

  const method = (request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    if (!originAllowed) {
      return jsonResponse({ ok: false, error: 'origin_not_allowed' }, 403, null);
    }
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id, Authorization, X-Firebase-Auth, X-Firebase-Token',
        'Access-Control-Max-Age': '86400',
        'X-Content-Type-Options': 'nosniff',
        Vary: 'Origin'
      }
    });
  }

  if (method !== 'POST') {
    return jsonResponse(
      { ok: false, error: 'method_not_allowed' },
      405,
      corsOrigin,
      { Allow: 'POST, OPTIONS' }
    );
  }

  let rawText = '';
  try {
    rawText = await request.text();
  } catch {
    return jsonResponse({ ok: false, error: 'unreadable_body' }, 400, corsOrigin);
  }

  if (Buffer.byteLength(rawText, 'utf8') > MAX_PAYMENT_BODY_BYTES) {
    return jsonResponse({ ok: false, error: 'payload_too_large' }, 413, corsOrigin);
  }

  const jsonResult = safeParseJson(rawText, { maxDepth: 10, maxKeys: 200 });
  if (!jsonResult.ok) {
    return jsonResponse({ ok: false, error: jsonResult.error }, 400, corsOrigin);
  }
  const body = jsonResult.value;

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: 'body_must_be_object' }, 400, corsOrigin);
  }

  const normTier = typeof body.tier === 'string' ? body.tier.trim().toLowerCase() : '';
  const normSeatType = typeof body.seatType === 'string' ? body.seatType.trim().toLowerCase() : '';
  const normCycle = typeof body.billingCycle === 'string' ? body.billingCycle.trim().toLowerCase() : '';

  const exactUah = getServerExpectedAmountUah(normTier, normSeatType, normCycle);
  if (exactUah === null) {
    return jsonResponse({ ok: false, error: 'invalid_sku' }, 400, corsOrigin);
  }

  const legalConsentVersion =
    typeof body.legalConsentVersion === 'string' ? body.legalConsentVersion.trim() : '';
  if (!legalConsentVersion || legalConsentVersion.length > 32) {
    return jsonResponse({ ok: false, error: 'legal_consent_required' }, 400, corsOrigin);
  }

  let bodyUid = '';
  if (body.uid !== undefined && body.uid !== null && body.uid !== '') {
    if (typeof body.uid !== 'string' || !isValidUid(body.uid)) {
      return jsonResponse({ ok: false, error: 'invalid_uid' }, 400, corsOrigin);
    }
    bodyUid = body.uid.trim();
  }

  const monobankToken = typeof env?.MONOBANK_TOKEN === 'string' ? env.MONOBANK_TOKEN.trim() : '';
  const isLiveMode = Boolean(monobankToken);
  const fetchImpl = resolveFetch(env, options);
  const auth = extractAuthToken(request);

  let verifiedUid = bodyUid;
  if (auth.headerPresent) {
    if (!auth.token) {
      return jsonResponse({ ok: false, error: 'invalid_auth_token' }, 401, corsOrigin);
    }
    const verification = await verifyCallerFirebaseToken(auth.token, bodyUid, env, options, fetchImpl);
    if (!verification || verification.valid !== true) {
      const errorCode = verification?.mismatch ? 'uid_token_mismatch' : 'invalid_auth_token';
      return jsonResponse({ ok: false, error: errorCode }, 401, corsOrigin);
    }
    verifiedUid = verification.uid || bodyUid;
  } else if (isLiveMode) {
    return jsonResponse({ ok: false, error: 'auth_required' }, 401, corsOrigin);
  }

  if (isLiveMode && !verifiedUid) {
    return jsonResponse({ ok: false, error: 'auth_required' }, 401, corsOrigin);
  }

  const orderId = `ord_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const store = resolveStore(env, options, fetchImpl);

  if (!isLiveMode) {
    const invoiceId = `sbx_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const pageUrl = `/app/?payment=sandbox&invoiceId=${encodeURIComponent(invoiceId)}`;

    await store.saveOrder({
      orderId,
      invoiceId,
      uid: verifiedUid || 'sandbox_user',
      buyerUid: verifiedUid || 'sandbox_user',
      tier: normTier,
      seatType: normSeatType,
      billingCycle: normCycle,
      amountUah: exactUah,
      amountKopecks: exactUah * 100,
      ccy: 980,
      legalConsentVersion,
      mode: 'sandbox',
      status: 'pending',
      pageUrl,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    return jsonResponse(
      {
        ok: true,
        mode: 'sandbox',
        invoiceId,
        orderId,
        amountUah: exactUah,
        tier: normTier,
        seatType: normSeatType,
        billingCycle: normCycle,
        pageUrl
      },
      200,
      corsOrigin
    );
  }

  if (!fetchImpl) {
    return jsonResponse({ ok: false, error: 'fetch_unavailable' }, 503, corsOrigin);
  }

  const baseUrl = resolveRequestBaseUrl(request, env);
  const redirectUrl =
    (typeof options?.redirectUrl === 'string' && options.redirectUrl.trim()) ||
    (typeof env?.MONOBANK_REDIRECT_URL === 'string' && env.MONOBANK_REDIRECT_URL.trim()) ||
    `${baseUrl}/app/?payment=return&orderId=${encodeURIComponent(orderId)}`;
  const webHookUrl =
    (typeof options?.webHookUrl === 'string' && options.webHookUrl.trim()) ||
    (typeof env?.MONOBANK_WEBHOOK_URL === 'string' && env.MONOBANK_WEBHOOK_URL.trim()) ||
    `${baseUrl}/api/payments/monobank/webhook`;

  const monoPayload = {
    amount: exactUah * 100,
    ccy: 980,
    merchantPaymInfo: {
      reference: orderId,
      destination: `StrictPass ${normTier.toUpperCase()} (${normSeatType}, ${normCycle})`
    },
    redirectUrl,
    webHookUrl
  };

  let monoRes;
  let monoData;
  try {
    monoRes = await fetchWithTimeout(fetchImpl, `${MONOBANK_API_BASE}/api/merchant/invoice/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Token': monobankToken
      },
      body: JSON.stringify(monoPayload)
    });
    if (!monoRes || !monoRes.ok) {
      return jsonResponse(
        {
          ok: false,
          error: 'monobank_upstream_error',
          upstreamStatus: monoRes ? monoRes.status : 0
        },
        502,
        corsOrigin
      );
    }
    monoData = await monoRes.json();
  } catch {
    return jsonResponse({ ok: false, error: 'monobank_network_error' }, 502, corsOrigin);
  }

  const invoiceId = typeof monoData?.invoiceId === 'string' ? monoData.invoiceId.trim() : '';
  const pageUrl = typeof monoData?.pageUrl === 'string' ? monoData.pageUrl.trim() : '';
  if (!invoiceId || !pageUrl) {
    return jsonResponse({ ok: false, error: 'monobank_invalid_response' }, 502, corsOrigin);
  }

  await store.saveOrder({
    orderId,
    invoiceId,
    uid: verifiedUid,
    buyerUid: verifiedUid,
    tier: normTier,
    seatType: normSeatType,
    billingCycle: normCycle,
    amountUah: exactUah,
    amountKopecks: exactUah * 100,
    ccy: 980,
    legalConsentVersion,
    mode: 'live',
    status: 'pending',
    pageUrl,
    createdAt: nowIso,
    updatedAt: nowIso
  });

  return jsonResponse(
    {
      ok: true,
      mode: 'live',
      invoiceId,
      orderId,
      amountUah: exactUah,
      tier: normTier,
      seatType: normSeatType,
      billingCycle: normCycle,
      pageUrl
    },
    200,
    corsOrigin
  );
}

async function resolveMonobankPublicKey(env = {}, options = {}, fetchImpl = null, opts = {}) {
  if (typeof options?.publicKey === 'string' && options.publicKey.trim()) {
    return options.publicKey.trim();
  }
  if (typeof env?.MONOBANK_PUBLIC_KEY === 'string' && env.MONOBANK_PUBLIC_KEY.trim()) {
    return env.MONOBANK_PUBLIC_KEY.trim();
  }

  const monobankToken = typeof env?.MONOBANK_TOKEN === 'string' ? env.MONOBANK_TOKEN.trim() : '';
  if (!monobankToken || !fetchImpl) {
    return '';
  }

  const forceRefresh = opts?.forceRefresh === true;
  const cache = env?.__pubkeyCache instanceof Map ? env.__pubkeyCache : MONOBANK_PUBKEY_CACHE;
  const refreshTsMap =
    env?.__pubkeyRefreshTs instanceof Map ? env.__pubkeyRefreshTs : MONOBANK_PUBKEY_REFRESH_TS;

  if (forceRefresh) {
    const lastRefresh = refreshTsMap.get(monobankToken) || 0;
    if (Date.now() - lastRefresh < PUBKEY_FORCE_REFRESH_COOLDOWN_MS) {
      return '';
    }
    cache.delete(monobankToken);
    refreshTsMap.set(monobankToken, Date.now());
  } else {
    const cached = cache.get(monobankToken);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.key;
    }
  }

  try {
    const res = await fetchWithTimeout(fetchImpl, `${MONOBANK_API_BASE}/api/merchant/pubkey`, {
      method: 'GET',
      headers: {
        'X-Token': monobankToken
      }
    });
    if (!res || !res.ok) return '';
    const data = await res.json();
    const keyStr = typeof data?.key === 'string' ? data.key.trim() : '';
    if (!keyStr) return '';
    cache.set(monobankToken, {
      key: keyStr,
      expiresAtMs: Date.now() + PUBKEY_CACHE_TTL_MS
    });
    return keyStr;
  } catch {
    return '';
  }
}

/**
 * Handles order status queries (`GET /api/payments/order-status?orderId=...`).
 * Enforces Firebase ID token ownership verification in live Monobank mode.
 */
export async function handleOrderStatus(request, env = {}, options = {}) {
  const origin = request.headers.get('Origin');
  const originPresent = origin !== null;
  const originAllowed = originPresent ? isOriginAllowed(origin, env) : false;
  const corsOrigin = originAllowed ? canonicalizeOrigin(origin) : null;

  if (originPresent && !originAllowed) {
    return jsonResponse({ ok: false, error: 'origin_not_allowed' }, 403, null);
  }

  const method = (request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    if (!originAllowed) {
      return jsonResponse({ ok: false, error: 'origin_not_allowed' }, 403, null);
    }
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id, Authorization, X-Firebase-Auth, X-Firebase-Token',
        'Access-Control-Max-Age': '86400',
        'X-Content-Type-Options': 'nosniff',
        Vary: 'Origin'
      }
    });
  }

  if (method !== 'GET') {
    return jsonResponse(
      { ok: false, error: 'method_not_allowed' },
      405,
      corsOrigin,
      { Allow: 'GET, OPTIONS' }
    );
  }

  let orderId = '';
  try {
    const parsedUrl = new URL(request.url, 'https://strictai.onrender.com');
    orderId = String(parsedUrl.searchParams.get('orderId') || '').trim();
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_url' }, 400, corsOrigin);
  }

  if (!orderId || orderId.length > 128) {
    return jsonResponse({ ok: false, error: 'missing_order_id' }, 400, corsOrigin);
  }

  const fetchImpl = resolveFetch(env, options);
  const store = resolveStore(env, options, fetchImpl);
  const order = await store.getOrder(orderId);
  if (!order) {
    return jsonResponse({ ok: false, error: 'order_not_found' }, 404, corsOrigin);
  }

  const monobankToken = typeof env?.MONOBANK_TOKEN === 'string' ? env.MONOBANK_TOKEN.trim() : '';
  const isLiveMode = Boolean(monobankToken);
  if (isLiveMode) {
    const auth = extractAuthToken(request);
    if (!auth.headerPresent || !auth.token) {
      return jsonResponse({ ok: false, error: 'auth_required' }, 401, corsOrigin);
    }
    const verification = await verifyCallerFirebaseToken(auth.token, '', env, options, fetchImpl);
    if (!verification || verification.valid !== true || !verification.uid) {
      return jsonResponse({ ok: false, error: 'invalid_auth_token' }, 401, corsOrigin);
    }
    const orderOwner = order.uid || order.buyerUid || '';
    if (!orderOwner || verification.uid !== orderOwner) {
      return jsonResponse({ ok: false, error: 'forbidden_order_access' }, 403, corsOrigin);
    }
  }

  return jsonResponse(
    {
      ok: true,
      orderId: order.orderId,
      invoiceId: order.invoiceId || null,
      status: order.status,
      paid: order.status === 'paid',
      mode: order.mode,
      tier: order.tier,
      seatType: order.seatType,
      billingCycle: order.billingCycle,
      amountUah: order.amountUah
    },
    200,
    corsOrigin
  );
}

function parseServiceAccount(rawServiceAccount) {
  if (!rawServiceAccount) return null;
  let parsed = null;
  if (typeof rawServiceAccount === 'string') {
    const trimmed = rawServiceAccount.trim();
    if (!trimmed) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  } else if (typeof rawServiceAccount === 'object') {
    parsed = rawServiceAccount;
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const rawPrivateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  const privateKey = rawPrivateKey.replace(/\\n/g, '\n').trim();
  const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';
  const tokenUri =
    typeof parsed.token_uri === 'string' && parsed.token_uri.trim()
      ? parsed.token_uri.trim()
      : GOOGLE_OAUTH_TOKEN_URL;

  if (!clientEmail || !privateKey) return null;
  return {
    clientEmail,
    privateKey,
    privateKeyId: typeof parsed.private_key_id === 'string' ? parsed.private_key_id.trim() : '',
    projectId,
    tokenUri
  };
}

/**
 * Activates `entitlementTier` and `strictPassVerified: true` in Firestore
 * `users/{uid}` using a Google Service Account RS256 OAuth2 access token,
 * and best-effort updates Firebase Auth customAttributes.
 */
export async function activateFirestoreEntitlement(uid, tier, env = {}, fetchImpl = null, orderCtx = {}) {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!isValidUid(cleanUid)) {
    return { ok: false, skipped: true, reason: 'invalid_uid' };
  }

  const normTier = typeof tier === 'string' ? tier.trim().toLowerCase() : '';
  if (normTier !== 'basic' && normTier !== 'pro' && normTier !== 'max') {
    return { ok: false, skipped: true, reason: 'invalid_tier' };
  }

  const rawSeat = typeof orderCtx?.seatType === 'string' ? orderCtx.seatType.trim().toLowerCase() : 'individual';
  const normSeatType = rawSeat === 'family' ? 'family' : 'individual';
  const rawCycle = typeof orderCtx?.billingCycle === 'string' ? orderCtx.billingCycle.trim().toLowerCase() : 'monthly';
  const normCycle = rawCycle === 'annual' || rawCycle === 'season' ? rawCycle : 'monthly';
  const orderId = typeof orderCtx?.orderId === 'string' ? orderCtx.orderId.trim() : '';
  const durationDays = normCycle === 'annual' ? 366 : (normCycle === 'season' ? 93 : 31);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + durationDays * 24 * 60 * 60 * 1000).toISOString();

  const sa = parseServiceAccount(env?.FIREBASE_SERVICE_ACCOUNT_JSON);
  if (!sa) {
    return { ok: false, skipped: true, reason: 'service_account_unconfigured' };
  }

  const projectId =
    sa.projectId ||
    (typeof env?.FIREBASE_PROJECT_ID === 'string' ? env.FIREBASE_PROJECT_ID.trim() : '');
  if (!projectId) {
    return { ok: false, skipped: true, reason: 'missing_project_id' };
  }

  const activeFetch = fetchImpl || resolveFetch(env, {});
  if (!activeFetch) {
    return { ok: false, skipped: false, reason: 'fetch_unavailable' };
  }

  try {
    const nowSec = Math.floor(nowMs / 1000);
    const header = { alg: 'RS256', typ: 'JWT' };
    if (sa.privateKeyId) header.kid = sa.privateKeyId;
    const claims = {
      iss: sa.clientEmail,
      scope: FIRESTORE_SCOPE,
      aud: sa.tokenUri,
      iat: nowSec,
      exp: nowSec + 3600
    };

    const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(claims))}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = base64UrlEncode(signer.sign(sa.privateKey));
    const assertion = `${signingInput}.${signature}`;

    const tokenBody =
      'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer' +
      `&assertion=${encodeURIComponent(assertion)}`;

    const tokenRes = await fetchWithTimeout(activeFetch, sa.tokenUri, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: tokenBody
    });
    if (!tokenRes || !tokenRes.ok) {
      return {
        ok: false,
        skipped: false,
        reason: `oauth_http_${tokenRes ? tokenRes.status : 'unknown'}`
      };
    }

    const tokenJson = await tokenRes.json();
    const accessToken = typeof tokenJson?.access_token === 'string' ? tokenJson.access_token.trim() : '';
    if (!accessToken) {
      return { ok: false, skipped: false, reason: 'missing_access_token' };
    }

    const updateFields = [
      'entitlementTier',
      'strictPassVerified',
      'seatType',
      'billingCycle',
      'strictPassOrderId',
      'strictPassUpdatedAt',
      'strictPassExpiresAt',
      'updatedAt'
    ];
    const maskQuery = updateFields.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&');
    const firestoreUrl =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}` +
      `/databases/(default)/documents/users/${encodeURIComponent(cleanUid)}?${maskQuery}`;

    const patchBody = {
      fields: {
        entitlementTier: { stringValue: normTier },
        strictPassVerified: { booleanValue: true },
        seatType: { stringValue: normSeatType },
        billingCycle: { stringValue: normCycle },
        strictPassOrderId: { stringValue: orderId },
        strictPassUpdatedAt: { timestampValue: nowIso },
        strictPassExpiresAt: { timestampValue: expiresAtIso },
        updatedAt: { timestampValue: nowIso }
      }
    };

    const fsRes = await fetchWithTimeout(activeFetch, firestoreUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(patchBody)
    });

    if (!fsRes || !fsRes.ok) {
      return {
        ok: false,
        skipped: false,
        reason: `firestore_http_${fsRes ? fsRes.status : 'unknown'}`
      };
    }

    // Best-effort Identity Toolkit custom attributes update so JWT claims carry paid tier
    try {
      const idToolkitUrl =
        `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`;
      await fetchWithTimeout(activeFetch, idToolkitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          localId: cleanUid,
          customAttributes: JSON.stringify({
            entitlementTier: normTier,
            seatType: normSeatType
          })
        })
      });
    } catch {
      // Non-fatal: Firestore entitlement is already persisted
    }

    return { ok: true, uid: cleanUid, tier: normTier, seatType: normSeatType, billingCycle: normCycle, projectId };
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      reason: err && err.message ? String(err.message) : 'firestore_activation_error'
    };
  }
}

/**
 * Handles Monobank Acquiring webhook callbacks (`POST /api/payments/monobank/webhook`).
 * Verifies X-Sign ECDSA P-256 signature over raw bytes, validates currency and server
 * SKU amount, enforces atomic lease + idempotency, and activates Firestore entitlement.
 */
export async function handleMonobankWebhook(request, env = {}, options = {}) {
  const method = (request.method || 'GET').toUpperCase();
  if (method !== 'POST') {
    return jsonResponse(
      { ok: false, error: 'method_not_allowed' },
      405,
      null,
      { Allow: 'POST' }
    );
  }

  let rawBuf;
  try {
    rawBuf = Buffer.from(await request.arrayBuffer());
  } catch {
    return jsonResponse({ ok: false, error: 'unreadable_body' }, 400);
  }

  if (rawBuf.length > MAX_WEBHOOK_BODY_BYTES) {
    return jsonResponse({ ok: false, error: 'payload_too_large' }, 413);
  }

  const xSign = request.headers.get('X-Sign') || request.headers.get('x-sign') || '';
  if (!xSign.trim()) {
    return jsonResponse({ ok: false, error: 'missing_signature' }, 401);
  }

  const fetchImpl = resolveFetch(env, options);
  const pubKey = await resolveMonobankPublicKey(env, options, fetchImpl);
  if (!pubKey) {
    return jsonResponse({ ok: false, error: 'public_key_unavailable' }, 503);
  }

  let sigValid = verifyMonobankSignature(rawBuf, xSign, pubKey);
  if (!sigValid) {
    const hasStaticKey =
      Boolean(typeof options?.publicKey === 'string' && options.publicKey.trim()) ||
      Boolean(typeof env?.MONOBANK_PUBLIC_KEY === 'string' && env.MONOBANK_PUBLIC_KEY.trim());
    const hasMonoToken = Boolean(typeof env?.MONOBANK_TOKEN === 'string' && env.MONOBANK_TOKEN.trim());
    if (!hasStaticKey && hasMonoToken && fetchImpl) {
      const refreshedKey = await resolveMonobankPublicKey(env, options, fetchImpl, { forceRefresh: true });
      if (refreshedKey) {
        sigValid = verifyMonobankSignature(rawBuf, xSign, refreshedKey);
      }
    }
  }
  if (!sigValid) {
    return jsonResponse({ ok: false, error: 'invalid_signature' }, 403);
  }

  const jsonResult = safeParseJson(rawBuf.toString('utf8'), { maxDepth: 10, maxKeys: 200 });
  if (!jsonResult.ok) {
    return jsonResponse({ ok: false, error: jsonResult.error }, 400);
  }
  const payload = jsonResult.value;

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonResponse({ ok: false, error: 'body_must_be_object' }, 400);
  }

  const invoiceId = typeof payload.invoiceId === 'string' ? payload.invoiceId.trim() : '';
  const status = typeof payload.status === 'string' ? payload.status.trim().toLowerCase() : '';
  const reference =
    typeof payload.reference === 'string' && payload.reference.trim()
      ? payload.reference.trim()
      : typeof payload.merchantPaymInfo?.reference === 'string'
        ? payload.merchantPaymInfo.reference.trim()
        : '';

  if (!invoiceId || !status) {
    return jsonResponse({ ok: false, error: 'invalid_webhook_payload' }, 400);
  }

  const store = resolveStore(env, options, fetchImpl);
  let order = await store.getOrderByInvoiceId(invoiceId);
  if (!order && reference) {
    order = await store.getOrder(reference);
  }

  if (!order) {
    return jsonResponse({ ok: false, error: 'order_not_found' }, 404);
  }

  if (order.invoiceId && order.invoiceId !== invoiceId) {
    return jsonResponse({ ok: false, error: 'invoice_order_mismatch' }, 400);
  }

  const isLiveMode = Boolean(typeof env?.MONOBANK_TOKEN === 'string' && env.MONOBANK_TOKEN.trim());
  if (isLiveMode && order.mode !== 'live') {
    return jsonResponse({ ok: false, error: 'sandbox_order_rejected_in_live_mode' }, 403);
  }

  const expectedCcy = order.ccy ?? 980;
  if (!Number.isSafeInteger(payload.ccy) || payload.ccy !== expectedCcy) {
    return jsonResponse({ ok: false, error: 'currency_mismatch' }, 400);
  }

  const serverExpectedUah = getServerExpectedAmountUah(
    order.tier,
    order.seatType,
    order.billingCycle
  );
  if (
    serverExpectedUah === null ||
    typeof order.amountUah !== 'number' ||
    order.amountUah !== serverExpectedUah ||
    typeof payload.amount !== 'number' ||
    !Number.isSafeInteger(payload.amount) ||
    payload.amount !== order.amountUah * 100
  ) {
    return jsonResponse({ ok: false, error: 'amount_mismatch' }, 400);
  }

  if (
    payload.finalAmount !== undefined &&
    (!Number.isSafeInteger(payload.finalAmount) || payload.finalAmount !== order.amountUah * 100)
  ) {
    return jsonResponse({ ok: false, error: 'amount_mismatch' }, 400);
  }

  if (status === 'success') {
    if (await store.isInvoiceProcessed(invoiceId)) {
      return jsonResponse(
        { ok: true, idempotent: true, status: 'already_processed' },
        200
      );
    }

    const leaseAcquired =
      typeof store.acquireInvoiceProcessingLease === 'function'
        ? await store.acquireInvoiceProcessingLease(invoiceId, 60)
        : true;
    if (!leaseAcquired) {
      if (await store.isInvoiceProcessed(invoiceId)) {
        return jsonResponse(
          { ok: true, idempotent: true, status: 'already_processed' },
          200
        );
      }
      return jsonResponse({ ok: false, error: 'invoice_processing_in_progress' }, 503);
    }

    try {
      const nowIso = new Date().toISOString();
      const updatedOrder = {
        ...order,
        invoiceId,
        status: 'paid',
        monobankStatus: 'success',
        paidAt: nowIso,
        updatedAt: nowIso
      };

      const orderUid = updatedOrder.uid || updatedOrder.buyerUid || '';
      if (orderUid) {
        const fsRes = await activateFirestoreEntitlement(
          orderUid,
          updatedOrder.tier,
          env,
          fetchImpl,
          updatedOrder
        );
        if (!fsRes?.ok && !fsRes?.skipped) {
          if (typeof store.releaseInvoiceProcessingLease === 'function') {
            await store.releaseInvoiceProcessingLease(invoiceId);
          }
          return jsonResponse({ ok: false, error: 'entitlement_activation_failed' }, 503);
        }
      }

      await store.saveOrder(updatedOrder);
      await store.markInvoiceProcessed(invoiceId);
      if (typeof store.releaseInvoiceProcessingLease === 'function') {
        await store.releaseInvoiceProcessingLease(invoiceId);
      }

      if (typeof options?.onPaidTelemetry === 'function') {
        await options.onPaidTelemetry({
          tier: updatedOrder.tier,
          seatType: updatedOrder.seatType,
          billingCycle: updatedOrder.billingCycle,
          amountUah: updatedOrder.amountUah,
          orderId: updatedOrder.orderId,
          invoiceId,
          uid: orderUid
        });
      }

      return jsonResponse(
        {
          ok: true,
          activated: true,
          orderId: updatedOrder.orderId,
          invoiceId
        },
        200
      );
    } catch {
      if (typeof store.releaseInvoiceProcessingLease === 'function') {
        await store.releaseInvoiceProcessingLease(invoiceId);
      }
      return jsonResponse({ ok: false, error: 'entitlement_activation_failed' }, 503);
    }
  }

  if (order.status !== 'paid') {
    await store.saveOrder({
      ...order,
      invoiceId,
      status,
      monobankStatus: status,
      updatedAt: new Date().toISOString()
    });
  }

  return jsonResponse(
    {
      ok: true,
      activated: false,
      status,
      orderId: order.orderId,
      invoiceId
    },
    200
  );
}
