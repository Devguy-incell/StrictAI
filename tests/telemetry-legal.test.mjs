/**
 * StrictAI Telemetry, Legal Routes, Privacy Sanitizer & Render Hardening Suite
 * Tests real `server.mjs` over ephemeral HTTP ports with zero external network calls.
 *
 * Run: node tests/telemetry-legal.test.mjs
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALLOWED_TELEMETRY_EVENTS,
  createAppServer,
  resetTelemetryStore
} from '../server.mjs';
import { resetRateLimitStore } from '../worker/llm-proxy.js';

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

function makeGeminiJsonResponse(text, finishReason = 'STOP', status = 200) {
  return new Response(
    JSON.stringify({
      candidates: [{ finishReason, content: { parts: [{ text }] } }]
    }),
    { status, headers: { 'Content-Type': 'application/json' } }
  );
}

function createMockGeminiFetch() {
  return async (_url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body?.generationConfig?.responseMimeType === 'application/json') {
      return makeGeminiJsonResponse(JSON.stringify({ allow: true, category: 'safe_study' }));
    }
    return makeGeminiJsonResponse(
      '1. Розглянь умову задачі покроково.\n2. Яку формулу варто застосувати спочатку?'
    );
  };
}

test('1. Legal routes (/offer, /offer.html, /privacy, /privacy.html) return 200, text/html, 2026-12-v1, FOP placeholder & security headers', async () => {
  resetTelemetryStore();
  const app = await startEphemeralServer();
  try {
    const paths = ['/offer', '/offer.html', '/privacy', '/privacy.html'];
    for (const p of paths) {
      const res = await fetch(`${app.baseUrl}${p}`);
      assert.equal(res.status, 200, `Expected 200 for ${p}, got ${res.status}`);

      const ct = res.headers.get('content-type') || '';
      assert.match(ct, /^text\/html/i, `Expected text/html for ${p}, got ${ct}`);

      assert.equal(res.headers.get('x-frame-options'), 'DENY', `Missing X-Frame-Options: DENY on ${p}`);
      assert.ok(res.headers.get('strict-transport-security'), `Missing Strict-Transport-Security on ${p}`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff', `Missing X-Content-Type-Options: nosniff on ${p}`);
      assert.ok(res.headers.get('content-security-policy'), `Missing Content-Security-Policy on ${p}`);

      const html = await res.text();
      assert.ok(html.includes('2026-12-v1'), `Expected 2026-12-v1 in ${p}`);
      assert.ok(html.includes('[НАЗВА ФОП'), `Expected [НАЗВА ФОП placeholder in ${p}`);
    }
  } finally {
    await app.close();
  }
});

test('2. POST /api/telemetry validation, PII rejection, payload limit (413) & CORS (403)', async () => {
  resetTelemetryStore();
  const app = await startEphemeralServer();
  const sid = 'sess_telemetry_test_01';

  try {
    for (const ev of ['landing_view', 'cta_open_app', 'ios_cta_click', 'app_boot', 'api_cold_start_ms', 'client_error']) {
      assert.equal(ALLOWED_TELEMETRY_EVENTS.has(ev), true, `Missing ${ev} in ALLOWED_TELEMETRY_EVENTS`);
    }

    // 2a. Valid batch of 6 events (including ios_cta_click + ios_ipa platform)
    const validRes = await fetch(`${app.baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: app.baseUrl
      },
      body: JSON.stringify({
        events: [
          { event: 'landing_view', platform: 'web_landing', sessionId: sid, props: { path: '/', theme: 'light' } },
          { event: 'cta_open_app', platform: 'web_landing', sessionId: sid, props: { source: 'hero' } },
          { event: 'ios_cta_click', platform: 'ios_ipa', sessionId: sid, props: { source: 'ios_hero_safari' } },
          { event: 'app_boot', platform: 'web_pwa', sessionId: sid, props: { demoParam: true } },
          { event: 'api_cold_start_ms', platform: 'web_pwa', sessionId: sid, props: { endpoint: 'health', durationMs: 140 } },
          { event: 'client_error', platform: 'web_pwa', sessionId: sid, props: { source: 'app-main.js', message: 'TestError' } }
        ]
      })
    });
    assert.equal(validRes.status, 200);
    const validJson = await validRes.json();
    assert.deepEqual(validJson, { ok: true, accepted: 6 });

    // 2b. Unknown event name -> 400
    const badEventRes = await fetch(`${app.baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [{ event: 'hack_event', platform: 'web_landing', sessionId: sid, props: {} }]
      })
    });
    assert.equal(badEventRes.status, 400);

    // 2c. Invalid platform -> 400
    const badPlatformRes = await fetch(`${app.baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [{ event: 'landing_view', platform: 'desktop_hack', sessionId: sid, props: {} }]
      })
    });
    assert.equal(badPlatformRes.status, 400);

    // 2d. PII keys in props -> 400
    for (const piiProps of [{ email: 'kid@example.com' }, { userMessage: 'secret' }]) {
      const piiKeyRes = await fetch(`${app.baseUrl}/api/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          events: [{ event: 'landing_view', platform: 'web_landing', sessionId: sid, props: piiProps }]
        })
      });
      assert.equal(piiKeyRes.status, 400, `Expected 400 for PII key ${JSON.stringify(piiProps)}`);
    }

    // 2e. Email-shaped string inside innocuous prop key -> 400
    const piiValueRes = await fetch(`${app.baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [{ event: 'cta_open_app', platform: 'web_landing', sessionId: sid, props: { source: 'kid@example.com' } }]
      })
    });
    assert.equal(piiValueRes.status, 400);

    // 2f. Payload > 16 KB (17000 bytes) -> 413
    const oversizedPadding = 'x'.repeat(17000);
    const oversizedPayload = JSON.stringify({
      events: [{ event: 'landing_view', platform: 'web_landing', sessionId: sid, props: { blob: oversizedPadding } }]
    });
    assert.ok(Buffer.byteLength(oversizedPayload, 'utf8') > 16384);
    const largeRes = await fetch(`${app.baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedPayload
    });
    assert.equal(largeRes.status, 413);

    // 2g. Disallowed CORS origin -> 403
    const corsRes = await fetch(`${app.baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil-site.com'
      },
      body: JSON.stringify({
        events: [{ event: 'landing_view', platform: 'web_landing', sessionId: sid, props: {} }]
      })
    });
    assert.equal(corsRes.status, 403);
  } finally {
    await app.close();
  }
});

test('3. GET /api/telemetry/summary fail-closed auth & aggregated metrics', async () => {
  resetTelemetryStore();
  const prevAdminKey = process.env.ADMIN_TELEMETRY_KEY;
  delete process.env.ADMIN_TELEMETRY_KEY;

  // 3a. Unset ADMIN_TELEMETRY_KEY -> 403 fail-closed
  const unconfiguredApp = await startEphemeralServer();
  try {
    const unsetRes = await fetch(`${unconfiguredApp.baseUrl}/api/telemetry/summary`);
    assert.equal(unsetRes.status, 403);
  } finally {
    await unconfiguredApp.close();
    if (prevAdminKey !== undefined) {
      process.env.ADMIN_TELEMETRY_KEY = prevAdminKey;
    }
  }

  // 3b. Configured ADMIN_TELEMETRY_KEY -> 401 missing, 403 wrong, 200 valid with full summary
  const adminKey = 'super-secret-telemetry-key-330';
  const app = await startEphemeralServer({
    envOverrides: { ADMIN_TELEMETRY_KEY: adminKey }
  });
  try {
    const ingestRes = await fetch(`${app.baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          { event: 'landing_view', platform: 'web_landing', sessionId: 'sess_summary_001', props: { path: '/' } },
          { event: 'api_cold_start_ms', platform: 'web_pwa', sessionId: 'sess_summary_001', props: { durationMs: 220 } },
          { event: 'client_error', platform: 'web_pwa', sessionId: 'sess_summary_001', props: { source: 'app-state.js', message: 'SampleTimeout' } }
        ]
      })
    });
    assert.equal(ingestRes.status, 200);

    const missingKeyRes = await fetch(`${app.baseUrl}/api/telemetry/summary`);
    assert.equal(missingKeyRes.status, 401);

    const wrongKeyRes = await fetch(`${app.baseUrl}/api/telemetry/summary`, {
      headers: { 'X-Admin-Key': 'wrong-key-000' }
    });
    assert.equal(wrongKeyRes.status, 403);

    const okRes = await fetch(`${app.baseUrl}/api/telemetry/summary`, {
      headers: { 'X-Admin-Key': adminKey }
    });
    assert.equal(okRes.status, 200);
    const summary = await okRes.json();
    assert.equal(summary.ok, true);
    assert.ok(summary.uniqueSessions >= 1, `Expected uniqueSessions >= 1, got ${summary.uniqueSessions}`);
    assert.ok(summary.funnel.landing_view >= 1, `Expected funnel.landing_view >= 1, got ${summary.funnel.landing_view}`);
    assert.equal(typeof summary.platforms.ios_ipa, 'number', 'Expected platforms.ios_ipa in summary');
    assert.equal(typeof summary.aiGateway, 'object');
    assert.ok(summary.aiGateway !== null);
    assert.equal(summary.coldStartAvgMs, 220);
    assert.ok(Array.isArray(summary.topClientErrors));
    assert.ok(summary.topClientErrors.length >= 1);
  } finally {
    await app.close();
  }
});

test('4. Render production hardening: POST /api/tutor downgrades spoofed planTier: "max" to demo (dailyLimit: 25) by default', async () => {
  resetTelemetryStore();
  resetRateLimitStore();
  const prevHint = process.env.ALLOW_CLIENT_TIER_HINT;
  delete process.env.ALLOW_CLIENT_TIER_HINT;

  const app = await startEphemeralServer({
    envOverrides: {
      GEMINI_API_KEYS: 'mock-render-hardening-key'
    },
    fetchImpl: createMockGeminiFetch()
  });

  try {
    const res = await fetch(`${app.baseUrl}/api/tutor`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: app.baseUrl
      },
      body: JSON.stringify({
        mode: 'tutor',
        subjectId: 'math',
        topicId: 'quadratics',
        personaId: 'socratic',
        uid: 'spoofed-student-uid-999',
        planTier: 'max',
        seatType: 'family',
        familyId: 'fam_spoof_01',
        userMessage: 'Поясни дискримінант квадратного рівняння'
      })
    });
    assert.equal(res.status, 200);
    const payload = await res.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.tier, 'demo');
    assert.equal(payload.dailyLimit, 25);
  } finally {
    await app.close();
    if (prevHint !== undefined) {
      process.env.ALLOW_CLIENT_TIER_HINT = prevHint;
    }
  }
});
