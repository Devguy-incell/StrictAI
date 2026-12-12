/**
 * StrictAI v3.7.0 Cybersecurity Hardening Audit Suite
 * Tests CSP, COOP, X-Permitted-Cross-Domain-Policies, HSTS, route-aware Permissions-Policy,
 * hardened JSON parsing (prototype pollution, depth bomb, key bomb), unified IP rate limiting,
 * and XSS reflection safety over real ephemeral HTTP ports with zero external calls.
 *
 * Run: node tests/security-audit.test.mjs
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAppServer,
  resetApkDownloadCache,
  resetIpaDownloadCache,
  resetTelemetryStore,
  safeParseJson as serverSafeParseJson
} from '../server.mjs';
import { safeParseJson as workerSafeParseJson } from '../worker/llm-proxy.js';
import { safeParseJson as paymentSafeParseJson } from '../worker/monobank-payments.js';

async function startEphemeralServer(options = {}) {
  const server = createAppServer(options);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    server,
    baseUrl,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      })
  };
}

test('1. Hardened HTTP Security Headers: CSP, COOP, XPCDP, HSTS & route-aware Permissions-Policy', async () => {
  resetTelemetryStore();
  const app = await startEphemeralServer();

  try {
    const publicRoutes = ['/', '/offer', '/privacy', '/admin', '/api/public-stats'];
    for (const route of publicRoutes) {
      const res = await fetch(`${app.baseUrl}${route}`);
      assert.equal(res.status, 200, `Expected 200 on ${route}`);

      const csp = res.headers.get('content-security-policy') || '';
      assert.ok(csp.includes("form-action 'self'"), `Missing form-action 'self' on ${route}`);
      assert.ok(csp.includes("object-src 'none'"), `Missing object-src 'none' on ${route}`);
      assert.ok(csp.includes("base-uri 'self'"), `Missing base-uri 'self' on ${route}`);
      assert.ok(csp.includes("frame-ancestors 'none'"), `Missing frame-ancestors 'none' on ${route}`);
      assert.equal(csp.includes("'unsafe-eval'"), false, `Unexpected unsafe-eval on ${route}`);

      assert.equal(
        res.headers.get('cross-origin-opener-policy'),
        'same-origin-allow-popups',
        `Missing COOP on ${route}`
      );
      assert.equal(
        res.headers.get('x-permitted-cross-domain-policies'),
        'none',
        `Missing X-Permitted-Cross-Domain-Policies on ${route}`
      );
      assert.equal(
        res.headers.get('strict-transport-security'),
        'max-age=31536000; includeSubDomains',
        `Missing HSTS on ${route}`
      );

      const perm = res.headers.get('permissions-policy') || '';
      assert.ok(perm.includes('camera=()'), `Expected camera=() on ${route}, got: ${perm}`);
      assert.ok(perm.includes('microphone=()'), `Expected microphone=() on ${route}, got: ${perm}`);
      assert.ok(perm.includes('geolocation=()'), `Expected geolocation=() on ${route}`);
      assert.ok(perm.includes('payment=()'), `Expected payment=() on ${route}`);
      assert.ok(perm.includes('usb=()'), `Expected usb=() on ${route}`);
    }

    const appRes = await fetch(`${app.baseUrl}/app/`);
    assert.equal(appRes.status, 200);
    const appPerm = appRes.headers.get('permissions-policy') || '';
    assert.ok(appPerm.includes('camera=(self)'), `Expected camera=(self) on /app/, got: ${appPerm}`);
    assert.ok(
      appPerm.includes('microphone=(self)'),
      `Expected microphone=(self) on /app/, got: ${appPerm}`
    );
    assert.ok(appPerm.includes('geolocation=()'), 'Expected geolocation=() on /app/');
    assert.ok(appPerm.includes('usb=()'), 'Expected usb=() on /app/');
  } finally {
    await app.close();
  }
});

test('2. Hardened JSON Parser (safeParseJson) rejects prototype pollution, depth > 10 & > 200 keys with 400 unsafe_json_payload', async () => {
  resetTelemetryStore();

  const protoPayload = '{"__proto__":{"polluted":true}}';
  const ctorPayload = '{"constructor":{"prototype":{"polluted":true}}}';

  let deepObj = { leaf: 1 };
  for (let i = 0; i < 11; i += 1) {
    deepObj = { nested: deepObj };
  }
  const deepPayload = JSON.stringify(deepObj);

  const keyBombObj = {};
  for (let i = 0; i < 205; i += 1) {
    keyBombObj[`k_${i}`] = i;
  }
  const keyBombPayload = JSON.stringify(keyBombObj);

  for (const fn of [serverSafeParseJson, workerSafeParseJson, paymentSafeParseJson]) {
    for (const badJson of [protoPayload, ctorPayload, deepPayload, keyBombPayload]) {
      const parsed = fn(badJson, { maxDepth: 10, maxKeys: 200 });
      assert.equal(parsed.ok, false);
      assert.equal(parsed.error, 'unsafe_json_payload');
    }
  }

  const app = await startEphemeralServer({
    envOverrides: {
      GEMINI_API_KEYS: 'mock-key-security-test',
      PUBLIC_API_RATE_LIMIT_MAX: '240',
      PAYMENTS_RATE_LIMIT_MAX: '60'
    }
  });

  try {
    const endpoints = [
      '/api/tutor',
      '/api/telemetry',
      '/api/payments/create-invoice',
      '/api/payments/webhook'
    ];

    for (const endpoint of endpoints) {
      for (const [label, body] of [
        ['__proto__', protoPayload],
        ['constructor.prototype', ctorPayload],
        ['depth>10', deepPayload],
        ['keys>200', keyBombPayload]
      ]) {
        const res = await fetch(`${app.baseUrl}${endpoint}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: app.baseUrl
          },
          body
        });
        assert.equal(res.status, 400, `Expected 400 for ${label} on ${endpoint}, got ${res.status}`);
        const json = await res.json();
        assert.equal(json.ok, false);
        assert.equal(
          json.error,
          'unsafe_json_payload',
          `Expected unsafe_json_payload for ${label} on ${endpoint}, got ${JSON.stringify(json)}`
        );
      }
    }

    assert.equal(Object.prototype.polluted, undefined);
  } finally {
    await app.close();
  }
});

test('3. Unified IP rate limiting enforces 429 + Retry-After across KB, public-stats, payments & downloads', async () => {
  resetTelemetryStore();
  resetApkDownloadCache();
  resetIpaDownloadCache();

  // 3a. Public API endpoints (/api/kb/catalog, /api/public-stats)
  const publicApp = await startEphemeralServer({
    envOverrides: { PUBLIC_API_RATE_LIMIT_MAX: '3' }
  });
  try {
    assert.equal((await fetch(`${publicApp.baseUrl}/api/kb/catalog`)).status, 200);
    assert.equal((await fetch(`${publicApp.baseUrl}/api/public-stats`)).status, 200);
    assert.equal((await fetch(`${publicApp.baseUrl}/api/kb/catalog`)).status, 200);

    const limitedKb = await fetch(`${publicApp.baseUrl}/api/kb/catalog`);
    assert.equal(limitedKb.status, 429);
    assert.ok(Number(limitedKb.headers.get('retry-after')) >= 1);
    assert.deepEqual(await limitedKb.json(), { ok: false, error: 'rate_limit_exceeded' });

    const limitedStats = await fetch(`${publicApp.baseUrl}/api/public-stats`);
    assert.equal(limitedStats.status, 429);
    assert.ok(Number(limitedStats.headers.get('retry-after')) >= 1);
  } finally {
    await publicApp.close();
  }

  // 3b. Payments (/api/payments/create-invoice)
  const payApp = await startEphemeralServer({
    envOverrides: { PAYMENTS_RATE_LIMIT_MAX: '2' }
  });
  try {
    const validOrderBody = JSON.stringify({
      tier: 'pro',
      seatType: 'individual',
      billingCycle: 'monthly',
      legalConsentVersion: '2026-12-v1'
    });
    for (let i = 0; i < 2; i += 1) {
      const okRes = await fetch(`${payApp.baseUrl}/api/payments/create-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: payApp.baseUrl },
        body: validOrderBody
      });
      assert.equal(okRes.status, 200);
    }
    const limitedPay = await fetch(`${payApp.baseUrl}/api/payments/create-invoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: payApp.baseUrl },
      body: validOrderBody
    });
    assert.equal(limitedPay.status, 429);
    assert.ok(Number(limitedPay.headers.get('retry-after')) >= 1);
    assert.deepEqual(await limitedPay.json(), { ok: false, error: 'rate_limit_exceeded' });
  } finally {
    await payApp.close();
  }

  // 3c. Downloads (/download/strictai.apk & /download/strictai.ipa)
  const dlApp = await startEphemeralServer({
    envOverrides: { DOWNLOAD_RATE_LIMIT_MAX: '2' },
    fetchImpl: async () => new Response(JSON.stringify({ message: 'unavailable' }), { status: 500 })
  });
  try {
    const apk1 = await fetch(`${dlApp.baseUrl}/download/strictai.apk`, {
      method: 'HEAD',
      headers: { Accept: 'application/json' }
    });
    assert.equal(apk1.status, 503);
    const ipa1 = await fetch(`${dlApp.baseUrl}/download/strictai.ipa`, {
      method: 'HEAD',
      headers: { Accept: 'application/json' }
    });
    assert.equal(ipa1.status, 503);

    const limitedApk = await fetch(`${dlApp.baseUrl}/download/strictai.apk`, { method: 'HEAD' });
    assert.equal(limitedApk.status, 429);
    assert.ok(Number(limitedApk.headers.get('retry-after')) >= 1);

    const limitedIpa = await fetch(`${dlApp.baseUrl}/download/strictai.ipa`, { method: 'HEAD' });
    assert.equal(limitedIpa.status, 429);
    assert.ok(Number(limitedIpa.headers.get('retry-after')) >= 1);
  } finally {
    await dlApp.close();
  }
});

test('4. XSS reflection safety: /api/kb/catalog?q=<script>alert(1)</script> returns application/json and never text/html', async () => {
  resetTelemetryStore();
  const app = await startEphemeralServer();

  try {
    const xssQuery = '<script>alert(1)</script>';
    const res = await fetch(`${app.baseUrl}/api/kb/catalog?q=${encodeURIComponent(xssQuery)}`);
    assert.equal(res.status, 200);
    const ct = res.headers.get('content-type') || '';
    assert.match(ct, /^application\/json/i);
    assert.equal(ct.toLowerCase().includes('text/html'), false);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

    const rawText = await res.text();
    assert.equal(rawText.includes('<script>alert(1)</script>'), false);
    const parsed = JSON.parse(rawText);
    assert.equal(parsed.ok, true);
    assert.equal(Array.isArray(parsed.methods), true);
  } finally {
    await app.close();
  }
});
