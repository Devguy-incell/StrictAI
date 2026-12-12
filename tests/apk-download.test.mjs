/**
 * StrictAI Direct APK Download Proxy & v3.6.0 Hardening Suite
 * Tests real `server.mjs` over ephemeral HTTP ports with zero external network calls.
 *
 * Run: node tests/apk-download.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ALLOWED_TELEMETRY_EVENTS,
  createAppServer,
  resetApkDownloadCache,
  resetIpaDownloadCache,
  resetTelemetryStore
} from '../server.mjs';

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

function makeFakeApkBuffer(tag = '3.6.0') {
  return Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.from(`StrictAI-APK-${tag}-binary-payload`, 'utf8')
  ]);
}

test('1. GET /download/strictai.apk proxies GitHub release APK directly (200, no redirect) & 2nd call hits 15-min cache', async () => {
  resetTelemetryStore();
  resetApkDownloadCache();

  const apkBytes = makeFakeApkBuffer('3.6.0');
  let apiCalls = 0;
  let assetCalls = 0;
  let observedApiHeaders = null;

  const mockFetch = async (url, init = {}) => {
    if (String(url).includes('/releases/latest')) {
      apiCalls += 1;
      observedApiHeaders = init.headers || {};
      return new Response(
        JSON.stringify({
          tag_name: 'v3.6.0',
          assets: [
            {
              name: 'checksums.txt',
              size: 128,
              browser_download_url: 'https://github.com/Devguy-incell/StrictAI/releases/download/v3.6.0/checksums.txt'
            },
            {
              name: 'StrictAI-v3.6.0-android.apk',
              size: apkBytes.length,
              browser_download_url:
                'https://github.com/Devguy-incell/StrictAI/releases/download/v3.6.0/StrictAI-v3.6.0-android.apk'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (
      url ===
      'https://github.com/Devguy-incell/StrictAI/releases/download/v3.6.0/StrictAI-v3.6.0-android.apk'
    ) {
      assetCalls += 1;
      return new Response(apkBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(apkBytes.length)
        }
      });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const emptyDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strictai-empty-dist-'));
  const app = await startEphemeralServer({
    distDir: emptyDistDir,
    fetchImpl: mockFetch,
    envOverrides: { GITHUB_TOKEN: 'ghp_secret_test_token_12345' }
  });

  try {
    // 1st call: MISS -> hits Release API once + Asset URL once
    const res1 = await fetch(`${app.baseUrl}/download/strictai.apk`, { redirect: 'manual' });
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('location'), null);
    assert.equal(res1.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.equal(res1.headers.get('content-disposition'), 'attachment; filename="StrictAI.apk"');
    assert.equal(res1.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res1.headers.get('x-strictai-apk-source'), 'github-release');
    assert.equal(res1.headers.get('x-strictai-apk-version'), 'v3.6.0');
    assert.equal(res1.headers.get('x-strictai-apk-cache'), 'MISS');
    assert.equal(res1.headers.get('cache-control'), 'private, max-age=300');
    assert.equal(res1.headers.get('content-length'), String(apkBytes.length));

    const body1 = Buffer.from(await res1.arrayBuffer());
    assert.deepEqual(body1, apkBytes);
    assert.equal(apiCalls, 1);
    assert.equal(assetCalls, 1);
    assert.equal(observedApiHeaders['User-Agent'], 'StrictAI-Server/3.7.0');
    assert.equal(observedApiHeaders.Accept, 'application/vnd.github+json');
    assert.equal(observedApiHeaders.Authorization, 'Bearer ghp_secret_test_token_12345');

    // 2nd call: HIT -> Release API NOT called again
    const res2 = await fetch(`${app.baseUrl}/download/strictai.apk`, { redirect: 'manual' });
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get('x-strictai-apk-source'), 'github-release');
    assert.equal(res2.headers.get('x-strictai-apk-version'), 'v3.6.0');
    assert.equal(res2.headers.get('x-strictai-apk-cache'), 'HIT');
    const body2 = Buffer.from(await res2.arrayBuffer());
    assert.deepEqual(body2, apkBytes);
    assert.equal(apiCalls, 1);
    assert.equal(assetCalls, 2);

    // HEAD request also supported cleanly
    const headRes = await fetch(`${app.baseUrl}/download/strictai.apk`, {
      method: 'HEAD',
      redirect: 'manual'
    });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.equal(headRes.headers.get('x-strictai-apk-cache'), 'HIT');
    const headBuf = Buffer.from(await headRes.arrayBuffer());
    assert.equal(headBuf.length, 0);

    // resetApkDownloadCache clears cached metadata
    resetApkDownloadCache();
    const res3 = await fetch(`${app.baseUrl}/download/strictai.apk`, { redirect: 'manual' });
    assert.equal(res3.status, 200);
    assert.equal(res3.headers.get('x-strictai-apk-cache'), 'MISS');
    assert.equal(apiCalls, 2);
  } finally {
    await app.close();
    fs.rmSync(emptyDistDir, { recursive: true, force: true });
  }
});

test('2. Local distDir APK takes priority over GitHub Releases (0 GitHub calls)', async () => {
  resetTelemetryStore();
  resetApkDownloadCache();

  const localDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strictai-local-dist-'));
  const outsideFile = path.join(os.tmpdir(), `strictai-outside-${Date.now()}.apk`);
  const localApkBytes = makeFakeApkBuffer('local-3.6.0');
  const genericApkBytes = makeFakeApkBuffer('generic-1.0.0');

  fs.writeFileSync(outsideFile, makeFakeApkBuffer('outside-secret'));
  fs.writeFileSync(path.join(localDir, 'zz-other.apk'), genericApkBytes);
  fs.writeFileSync(path.join(localDir, 'StrictAI-v3.6.0-android.apk'), localApkBytes);
  try {
    fs.symlinkSync(outsideFile, path.join(localDir, 'StrictAI-symlink-escape.apk'));
  } catch {
    // Ignore if platform disallows symlinks
  }

  let fetchCalls = 0;
  const app = await startEphemeralServer({
    distDir: localDir,
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error('GitHub fetch should not be called when local APK exists');
    }
  });

  try {
    const res = await fetch(`${app.baseUrl}/download/strictai.apk`, { redirect: 'manual' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="StrictAI.apk"');
    assert.equal(res.headers.get('content-length'), String(localApkBytes.length));
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-strictai-apk-source'), 'local');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=300');

    const body = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(body, localApkBytes);
    assert.equal(fetchCalls, 0);
  } finally {
    await app.close();
    fs.rmSync(localDir, { recursive: true, force: true });
    fs.rmSync(outsideFile, { force: true });
  }
});

test('3. Graceful 503 fallback (JSON & Ukrainian HTML) when GitHub API returns 500, times out, or returns untrusted host', async () => {
  resetTelemetryStore();
  resetApkDownloadCache();

  const emptyDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strictai-fallback-dist-'));
  const secretToken = 'ghp_must_never_leak_987654';

  try {
    // 3a. GitHub API returns 500
    let mode = '500';
    const app = await startEphemeralServer({
      distDir: emptyDistDir,
      apkFetchTimeoutMs: 40,
      envOverrides: { GITHUB_TOKEN: secretToken },
      fetchImpl: async (_url, init = {}) => {
        if (mode === '500') {
          return new Response(JSON.stringify({ message: 'Upstream failure' }), { status: 500 });
        }
        if (mode === 'timeout') {
          return new Promise((_resolve, reject) => {
            if (init.signal) {
              init.signal.addEventListener(
                'abort',
                () => reject(new DOMException('The operation was aborted', 'AbortError')),
                { once: true }
              );
            }
          });
        }
        // mode === 'ssrf'
        return new Response(
          JSON.stringify({
            tag_name: 'v3.6.0',
            assets: [
              {
                name: 'StrictAI-v3.6.0-android.apk',
                size: 100,
                browser_download_url: 'https://evil.example.com/StrictAI-v3.6.0-android.apk'
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    });

    try {
      // JSON Accept on 500
      const jsonRes = await fetch(`${app.baseUrl}/download/strictai.apk`, {
        headers: { Accept: 'application/json' }
      });
      assert.equal(jsonRes.status, 503);
      assert.match(jsonRes.headers.get('content-type') || '', /^application\/json/i);
      const jsonBody = await jsonRes.json();
      assert.equal(jsonBody.ok, false);
      assert.equal(jsonBody.error, 'apk_temporarily_unavailable');
      assert.ok(typeof jsonBody.message === 'string' && jsonBody.message.length > 0);
      assert.equal(JSON.stringify(jsonBody).includes(secretToken), false);

      // HTML Accept on timeout
      mode = 'timeout';
      const htmlRes = await fetch(`${app.baseUrl}/download/strictai.apk`, {
        headers: { Accept: 'text/html,application/xhtml+xml' }
      });
      assert.equal(htmlRes.status, 503);
      assert.match(htmlRes.headers.get('content-type') || '', /^text\/html/i);
      const htmlText = await htmlRes.text();
      assert.ok(htmlText.includes('lang="uk"'));
      assert.ok(htmlText.includes('/download/strictai.apk'));
      assert.ok(htmlText.includes('/app/'));
      assert.equal(htmlText.includes(secretToken), false);
      assert.equal(htmlText.includes('at '), false);

      // Untrusted SSRF asset host rejected -> 503
      mode = 'ssrf';
      const ssrfRes = await fetch(`${app.baseUrl}/download/strictai.apk`, {
        headers: { Accept: 'application/json' }
      });
      assert.equal(ssrfRes.status, 503);
      const ssrfBody = await ssrfRes.json();
      assert.equal(ssrfBody.error, 'apk_temporarily_unavailable');
    } finally {
      await app.close();
    }
  } finally {
    fs.rmSync(emptyDistDir, { recursive: true, force: true });
  }
});

test('4. Static /dist/* access blocked (403), rate limit (429), version 3.6.0 & new telemetry events', async () => {
  resetTelemetryStore();
  resetApkDownloadCache();

  const localDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strictai-ratelimit-dist-'));
  const apkBytes = makeFakeApkBuffer('ratelimit');
  fs.writeFileSync(path.join(localDir, 'StrictAI-v3.6.0-android.apk'), apkBytes);

  const app = await startEphemeralServer({ distDir: localDir });
  try {
    // /dist/* blocked
    for (const blockedPath of ['/dist', '/dist/', '/dist/StrictAI-v3.6.0-android.apk']) {
      const blockedRes = await fetch(`${app.baseUrl}${blockedPath}`);
      assert.equal(blockedRes.status, 403, `Expected 403 for ${blockedPath}`);
    }

    // /health reports version 3.7.0
    const healthRes = await fetch(`${app.baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.version, '3.7.0');

    // New telemetry events allowlisted
    for (const ev of [
      'apk_download_started',
      'cta_tab_about',
      'error_notebook_drill',
      'prep_plan_updated',
      'parent_report_exported'
    ]) {
      assert.equal(ALLOWED_TELEMETRY_EVENTS.has(ev), true, `Missing telemetry event ${ev}`);
    }

    // Rate limit: 30 allowed, 31st -> 429 + Retry-After
    for (let i = 0; i < 30; i += 1) {
      const okRes = await fetch(`${app.baseUrl}/download/strictai.apk`, { method: 'HEAD' });
      assert.equal(okRes.status, 200, `Expected 200 on request #${i + 1}`);
    }
    const limitedRes = await fetch(`${app.baseUrl}/download/strictai.apk`, { method: 'HEAD' });
    assert.equal(limitedRes.status, 429);
    assert.ok(Number(limitedRes.headers.get('retry-after')) >= 1);
  } finally {
    await app.close();
    fs.rmSync(localDir, { recursive: true, force: true });
  }
});

test('5. Redirect hop allowlist rejects evil Location (503), clears cache on asset error, & records server apk_download_started', async () => {
  resetTelemetryStore();
  resetApkDownloadCache();

  const emptyDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strictai-redir-dist-'));
  const apkBytes = makeFakeApkBuffer('3.6.0-redir');
  const adminKey = 'test-admin-key-360-apk';
  let scenario = 'evil_redirect';
  let apiHits = 0;

  const mockFetch = async (url, init = {}) => {
    const urlStr = String(url);
    if (urlStr.includes('/releases/latest')) {
      apiHits += 1;
      if (scenario === 'api_redirect_evil') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://evil.example/api.json' }
        });
      }
      return new Response(
        JSON.stringify({
          tag_name: 'v3.6.0',
          assets: [
            {
              name: 'StrictAI-v3.6.0-android.apk',
              size: apkBytes.length,
              browser_download_url:
                'https://github.com/Devguy-incell/StrictAI/releases/download/v3.6.0/StrictAI-v3.6.0-android.apk'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (urlStr === 'https://github.com/Devguy-incell/StrictAI/releases/download/v3.6.0/StrictAI-v3.6.0-android.apk') {
      if (scenario === 'evil_redirect') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://evil.example/apk.bin' }
        });
      }
      if (scenario === 'good_redirect_then_500') {
        return new Response(null, { status: 500 });
      }
      if (scenario === 'good_redirect') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://objects.githubusercontent.com/github-production-release-asset/StrictAI.apk' }
        });
      }
    }

    if (urlStr === 'https://objects.githubusercontent.com/github-production-release-asset/StrictAI.apk') {
      assert.equal(init.headers?.Authorization, undefined, 'Cross-origin redirect must not forward Authorization');
      return new Response(apkBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(apkBytes.length)
        }
      });
    }

    throw new Error(`Unexpected fetch URL (should not follow evil redirect): ${urlStr}`);
  };

  const app = await startEphemeralServer({
    distDir: emptyDistDir,
    fetchImpl: mockFetch,
    envOverrides: {
      ADMIN_TELEMETRY_KEY: adminKey,
      GITHUB_TOKEN: 'ghp_test_token_360'
    }
  });

  try {
    // 5a. Asset redirect to evil.example -> 503 and cache NOT committed
    scenario = 'evil_redirect';
    const evilAssetRes = await fetch(`${app.baseUrl}/download/strictai.apk`, {
      headers: { Accept: 'application/json' }
    });
    assert.equal(evilAssetRes.status, 503);
    assert.equal(apiHits, 1);

    // 5b. Release API redirect to evil.example -> 503
    scenario = 'api_redirect_evil';
    const evilApiRes = await fetch(`${app.baseUrl}/download/strictai.apk`, {
      headers: { Accept: 'application/json' }
    });
    assert.equal(evilApiRes.status, 503);
    assert.equal(apiHits, 2);

    // 5c. Allowed redirect (github.com -> objects.githubusercontent.com) succeeds (200) and populates cache
    scenario = 'good_redirect';
    const okRes = await fetch(`${app.baseUrl}/download/strictai.apk`, { redirect: 'manual' });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('x-strictai-apk-cache'), 'MISS');
    const body = Buffer.from(await okRes.arrayBuffer());
    assert.deepEqual(body, apkBytes);
    assert.equal(apiHits, 3);

    // 5d. Server-side apk_download_started telemetry incremented on GET 200 (even without client JS)
    const sumRes = await fetch(`${app.baseUrl}/api/telemetry/summary`, {
      headers: { 'X-Admin-Key': adminKey }
    });
    assert.equal(sumRes.status, 200);
    const sumJson = await sumRes.json();
    assert.equal(sumJson.funnel.apk_download_started, 1);

    // 5e. Subsequent asset 500 on cache HIT clears cache so next call re-fetches Release API
    scenario = 'good_redirect_then_500';
    const failHitRes = await fetch(`${app.baseUrl}/download/strictai.apk`, {
      headers: { Accept: 'application/json' }
    });
    assert.equal(failHitRes.status, 503);
    assert.equal(apiHits, 3, 'Cache HIT should not call release API before asset failure');

    scenario = 'good_redirect';
    const recoveredRes = await fetch(`${app.baseUrl}/download/strictai.apk`, { redirect: 'manual' });
    assert.equal(recoveredRes.status, 200);
    assert.equal(recoveredRes.headers.get('x-strictai-apk-cache'), 'MISS');
    assert.equal(apiHits, 4, 'Failed asset fetch must clear cache so next call re-fetches API');
  } finally {
    await app.close();
    fs.rmSync(emptyDistDir, { recursive: true, force: true });
  }
});

test('6. GET /download/strictai.ipa proxies GitHub release IPA (200, 15-min cache), prioritizes local dist IPA, records telemetry & falls back cleanly (503)', async () => {
  resetTelemetryStore();
  resetApkDownloadCache();
  resetIpaDownloadCache();

  const ipaBytes = Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.from('StrictAI-IPA-3.7.0-binary-payload', 'utf8')
  ]);
  const adminKey = 'test-admin-key-370-ipa';
  let apiCalls = 0;
  let assetCalls = 0;
  let failMode = false;

  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes('/releases/latest')) {
      apiCalls += 1;
      if (failMode) {
        return new Response(JSON.stringify({ message: 'Upstream down' }), { status: 500 });
      }
      return new Response(
        JSON.stringify({
          tag_name: 'v3.7.0',
          assets: [
            {
              name: 'StrictAI-v3.7.0-android.apk',
              size: 100,
              browser_download_url:
                'https://github.com/Devguy-incell/StrictAI/releases/download/v3.7.0/StrictAI-v3.7.0-android.apk'
            },
            {
              name: 'StrictAI-v3.7.0-ios.ipa',
              size: ipaBytes.length,
              browser_download_url:
                'https://github.com/Devguy-incell/StrictAI/releases/download/v3.7.0/StrictAI-v3.7.0-ios.ipa'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (
      u ===
      'https://github.com/Devguy-incell/StrictAI/releases/download/v3.7.0/StrictAI-v3.7.0-ios.ipa'
    ) {
      assetCalls += 1;
      return new Response(ipaBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(ipaBytes.length)
        }
      });
    }

    throw new Error(`Unexpected IPA fetch URL: ${u}`);
  };

  const emptyDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strictai-empty-ipa-dist-'));
  const app = await startEphemeralServer({
    distDir: emptyDistDir,
    fetchImpl: mockFetch,
    envOverrides: { ADMIN_TELEMETRY_KEY: adminKey }
  });

  try {
    // 1st call: MISS
    const res1 = await fetch(`${app.baseUrl}/download/strictai.ipa`, { redirect: 'manual' });
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('content-type'), 'application/octet-stream');
    assert.equal(res1.headers.get('content-disposition'), 'attachment; filename="StrictAI.ipa"');
    assert.equal(res1.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res1.headers.get('x-strictai-ipa-source'), 'github-release');
    assert.equal(res1.headers.get('x-strictai-ipa-version'), 'v3.7.0');
    assert.equal(res1.headers.get('x-strictai-ipa-cache'), 'MISS');
    assert.deepEqual(Buffer.from(await res1.arrayBuffer()), ipaBytes);
    assert.equal(apiCalls, 1);
    assert.equal(assetCalls, 1);

    // 2nd call: HIT
    const res2 = await fetch(`${app.baseUrl}/download/strictai.ipa`, { redirect: 'manual' });
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get('x-strictai-ipa-cache'), 'HIT');
    assert.deepEqual(Buffer.from(await res2.arrayBuffer()), ipaBytes);
    assert.equal(apiCalls, 1);
    assert.equal(assetCalls, 2);

    // Server-side ipa_download_started telemetry recorded
    const sumRes = await fetch(`${app.baseUrl}/api/telemetry/summary`, {
      headers: { 'X-Admin-Key': adminKey }
    });
    assert.equal(sumRes.status, 200);
    const sumJson = await sumRes.json();
    assert.equal(sumJson.funnel.ipa_download_started, 2);

    // Graceful 503 fallback when cache cleared and upstream fails
    resetIpaDownloadCache();
    failMode = true;
    const jsonErr = await fetch(`${app.baseUrl}/download/strictai.ipa`, {
      headers: { Accept: 'application/json' }
    });
    assert.equal(jsonErr.status, 503);
    assert.equal((await jsonErr.json()).error, 'ipa_temporarily_unavailable');

    const htmlErr = await fetch(`${app.baseUrl}/download/strictai.ipa`, {
      headers: { Accept: 'text/html' }
    });
    assert.equal(htmlErr.status, 503);
    const htmlErrText = await htmlErr.text();
    assert.ok(htmlErrText.includes('lang="uk"'));
    assert.ok(htmlErrText.includes('/download/strictai.ipa'));
  } finally {
    await app.close();
    fs.rmSync(emptyDistDir, { recursive: true, force: true });
  }

  // Local dist IPA priority
  const localDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strictai-local-ipa-dist-'));
  const localIpaBytes = Buffer.from('Local-StrictAI-IPA-3.7.0', 'utf8');
  fs.writeFileSync(path.join(localDir, 'StrictAI-v3.7.0-ios.ipa'), localIpaBytes);
  const localApp = await startEphemeralServer({
    distDir: localDir,
    fetchImpl: async () => {
      throw new Error('GitHub fetch must not be called when local IPA exists');
    }
  });
  try {
    const localRes = await fetch(`${localApp.baseUrl}/download/strictai.ipa`, { redirect: 'manual' });
    assert.equal(localRes.status, 200);
    assert.equal(localRes.headers.get('content-type'), 'application/octet-stream');
    assert.equal(localRes.headers.get('content-disposition'), 'attachment; filename="StrictAI.ipa"');
    assert.equal(localRes.headers.get('x-strictai-ipa-source'), 'local');
    assert.deepEqual(Buffer.from(await localRes.arrayBuffer()), localIpaBytes);
  } finally {
    await localApp.close();
    fs.rmSync(localDir, { recursive: true, force: true });
  }
});
