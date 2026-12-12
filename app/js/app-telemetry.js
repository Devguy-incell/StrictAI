/**
 * StrictAI App Telemetry, PII Sanitizer, Offline Queue & Cold-Start Warmup
 * Zero external dependencies, zero emojis.
 * Exposes window.StrictAppTelemetry
 */
(function (globalScope) {
  'use strict';

  var QUEUE_STORAGE_KEY = 'strictai_app_telemetry_q1';
  var SESSION_STORAGE_KEY = 'strictai_app_telemetry_sid';
  var MAX_QUEUE_SIZE = 50;
  var FLUSH_INTERVAL_MS = 10000;
  var HEALTH_TIMEOUT_MS = 25000;

  var FORBIDDEN_KEYS = {
    email: true,
    mail: true,
    useremail: true,
    password: true,
    passwordhash: true,
    passwd: true,
    pwd: true,
    pin: true,
    pinhash: true,
    parentpinhash: true,
    token: true,
    idtoken: true,
    accesstoken: true,
    refreshtoken: true,
    handofftoken: true,
    secret: true,
    authorization: true,
    auth: true,
    cookie: true,
    phone: true,
    phonenumber: true,
    mobile: true,
    address: true,
    displayname: true,
    fullname: true,
    firstname: true,
    lastname: true,
    username: true,
    name: true,
    studentname: true,
    usermessage: true,
    prompttext: true,
    notes: true,
    apikey: true,
    ip: true,
    ipaddress: true
  };

  var EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  var EMAIL_TEST_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

  var memoryQueueFallback = [];
  var sessionIdCache = null;
  var flushTimerId = null;
  var flushing = false;
  var warmupPromise = null;
  var listenersBound = false;

  function hasWindow() {
    return typeof window !== 'undefined';
  }

  function hasDocument() {
    return typeof document !== 'undefined';
  }

  function detectPlatform() {
    if (hasWindow() && window.Capacitor) {
      var capPlatform = typeof window.Capacitor.getPlatform === 'function'
        ? window.Capacitor.getPlatform()
        : '';
      return capPlatform === 'ios' ? 'ios_ipa' : 'android_apk';
    }
    return 'web_pwa';
  }

  function resolveTelemetryUrl() {
    var gw = hasWindow() && typeof window.STRICT_AI_GATEWAY_URL === 'string'
      ? window.STRICT_AI_GATEWAY_URL.trim()
      : '';
    if (!gw) {
      return '/api/telemetry';
    }
    if (gw.indexOf('/api/tutor') !== -1) {
      return gw.replace('/api/tutor', '/api/telemetry');
    }
    return '/api/telemetry';
  }

  function resolveHealthUrl() {
    var gw = hasWindow() && typeof window.STRICT_AI_GATEWAY_URL === 'string'
      ? window.STRICT_AI_GATEWAY_URL.trim()
      : '';
    if (!gw) {
      return '/health';
    }
    if (gw.indexOf('/api/tutor') !== -1) {
      return gw.replace('/api/tutor', '/health');
    }
    return '/health';
  }

  function generateSessionId() {
    var rand = Math.random().toString(36).slice(2, 10);
    return 'sess_' + Date.now().toString(36) + '_' + rand;
  }

  function getSessionId() {
    if (sessionIdCache) {
      return sessionIdCache;
    }
    try {
      if (hasWindow() && window.sessionStorage) {
        var existing = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
        if (existing && existing.indexOf('sess_') === 0) {
          sessionIdCache = existing;
          return sessionIdCache;
        }
        var created = generateSessionId();
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, created);
        sessionIdCache = created;
        return sessionIdCache;
      }
    } catch (_err) {
      /* ignore sessionStorage restrictions */
    }
    sessionIdCache = generateSessionId();
    return sessionIdCache;
  }

  function isForbiddenKey(key) {
    var normalized = String(key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (Object.prototype.hasOwnProperty.call(FORBIDDEN_KEYS, normalized)) {
      return true;
    }
    if (normalized.indexOf('email') !== -1 || normalized.indexOf('password') !== -1) {
      return true;
    }
    return false;
  }

  function sanitizeString(val, scrubOnly) {
    var s = String(val || '');
    if (EMAIL_TEST_REGEX.test(s)) {
      if (!scrubOnly) {
        return null;
      }
      s = s.replace(EMAIL_REGEX, '[redacted_email]');
    }
    if (s.length > 240) {
      s = s.slice(0, 240);
    }
    return s;
  }

  function sanitizeValue(val, depth, scrubEmailsInStrings) {
    if (val === undefined || val === null) {
      return null;
    }
    var t = typeof val;
    if (t === 'boolean') {
      return val;
    }
    if (t === 'number') {
      return isFinite(val) ? val : null;
    }
    if (t === 'string') {
      return sanitizeString(val, scrubEmailsInStrings);
    }
    if (depth >= 3) {
      return null;
    }
    if (Array.isArray(val)) {
      var arrOut = [];
      for (var i = 0; i < val.length && arrOut.length < 15; i++) {
        var cleanItem = sanitizeValue(val[i], depth + 1, scrubEmailsInStrings);
        if (cleanItem !== null && cleanItem !== undefined) {
          arrOut.push(cleanItem);
        }
      }
      return arrOut;
    }
    if (t === 'object') {
      return sanitizeProps(val, depth + 1, scrubEmailsInStrings);
    }
    return null;
  }

  function sanitizeProps(props, depth, scrubEmailsInStrings) {
    if (!props || typeof props !== 'object') {
      return {};
    }
    var currentDepth = depth || 0;
    var out = {};
    var keys = Object.keys(props);
    var count = 0;
    for (var i = 0; i < keys.length && count < 24; i++) {
      var k = keys[i];
      if (!k || isForbiddenKey(k)) {
        continue;
      }
      var clean = sanitizeValue(props[k], currentDepth, Boolean(scrubEmailsInStrings));
      if (clean !== null && clean !== undefined) {
        out[k] = clean;
        count += 1;
      }
    }
    return out;
  }

  function readQueue() {
    try {
      if (hasWindow() && window.localStorage) {
        var raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
        if (!raw) {
          return [];
        }
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.slice(-MAX_QUEUE_SIZE);
        }
      }
    } catch (_err) {
      /* fallback to memoryQueueFallback */
    }
    return memoryQueueFallback.slice(-MAX_QUEUE_SIZE);
  }

  function writeQueue(queue) {
    var trimmed = Array.isArray(queue) ? queue.slice(-MAX_QUEUE_SIZE) : [];
    memoryQueueFallback = trimmed.slice();
    try {
      if (hasWindow() && window.localStorage) {
        window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(trimmed));
      }
    } catch (_err) {
      /* ignore quota errors */
    }
  }

  function clearQueue() {
    memoryQueueFallback = [];
    try {
      if (hasWindow() && window.localStorage) {
        window.localStorage.removeItem(QUEUE_STORAGE_KEY);
      }
    } catch (_err) {
      /* ignore */
    }
  }

  function buildPayload(eventsBatch) {
    return JSON.stringify({
      sessionId: getSessionId(),
      platform: detectPlatform(),
      sentAt: new Date().toISOString(),
      events: eventsBatch
    });
  }

  function sendWithKeepaliveFetch(url, bodyStr) {
    if (typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, networkError: true });
    }
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bodyStr,
      keepalive: true
    }).then(function (res) {
      return { ok: res.ok, status: res.status };
    }).catch(function () {
      return { ok: false, networkError: true };
    });
  }

  function sendBeaconOrKeepalive(url, bodyStr) {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        var blob = typeof Blob === 'function'
          ? new Blob([bodyStr], { type: 'application/json' })
          : bodyStr;
        var queued = navigator.sendBeacon(url, blob);
        if (queued) {
          return Promise.resolve({ ok: true, beacon: true });
        }
      } catch (_err) {
        /* fallback to fetch keepalive */
      }
    }
    return sendWithKeepaliveFetch(url, bodyStr);
  }

  function track(eventName, props) {
    var name = String(eventName || '').trim();
    if (!name) {
      return null;
    }
    var scrubEmails = name === 'client_error';
    var cleanProps = sanitizeProps(props || {}, 0, scrubEmails);
    var entry = {
      id: 'ev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
      event: name.slice(0, 64),
      ts: new Date().toISOString(),
      sessionId: getSessionId(),
      platform: detectPlatform(),
      props: cleanProps
    };

    var queue = readQueue();
    queue.push(entry);
    if (queue.length > MAX_QUEUE_SIZE) {
      queue = queue.slice(-MAX_QUEUE_SIZE);
    }
    writeQueue(queue);
    return entry;
  }

  async function flush(useBeacon) {
    if (flushing && !useBeacon) {
      return { flushed: 0, skipped: true };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { flushed: 0, offline: true };
    }

    var queue = readQueue();
    if (!queue.length) {
      return { flushed: 0 };
    }

    var url = resolveTelemetryUrl();
    var batch = queue.slice();
    var bodyStr = buildPayload(batch);

    if (useBeacon) {
      writeQueue([]);
      var beaconRes = await sendBeaconOrKeepalive(url, bodyStr);
      if (!beaconRes.ok && beaconRes.networkError) {
        var currentAfterBeacon = readQueue();
        writeQueue(batch.concat(currentAfterBeacon));
      }
      return { flushed: beaconRes.ok ? batch.length : 0 };
    }

    flushing = true;
    try {
      var res = await sendWithKeepaliveFetch(url, bodyStr);
      var shouldRequeue = Boolean(res.networkError || (res.status && res.status >= 500));
      if (!shouldRequeue) {
        var latestQueue = readQueue();
        var sentIds = {};
        for (var i = 0; i < batch.length; i++) {
          sentIds[batch[i].id] = true;
        }
        var remaining = latestQueue.filter(function (item) {
          return !sentIds[item.id];
        });
        writeQueue(remaining);
        return { flushed: batch.length, ok: Boolean(res.ok), status: res.status };
      }
      return { flushed: 0, requeued: true, status: res.status || 0 };
    } finally {
      flushing = false;
    }
  }

  function nowMs() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  async function warmupHealth() {
    if (warmupPromise) {
      return warmupPromise;
    }
    if (typeof fetch !== 'function') {
      return { ok: false, durationMs: 0 };
    }

    var healthUrl = resolveHealthUrl();
    var startMs = nowMs();

    warmupPromise = (async function () {
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      var timeoutId = controller
        ? setTimeout(function () {
            try {
              controller.abort();
            } catch (_err) {
              /* ignore */
            }
          }, HEALTH_TIMEOUT_MS)
        : null;

      var ok = false;
      try {
        var res = await fetch(healthUrl, {
          method: 'GET',
          cache: 'no-store',
          signal: controller ? controller.signal : undefined
        });
        ok = Boolean(res && res.ok);
      } catch (_err) {
        ok = false;
      } finally {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
      }

      var durationMs = Math.max(0, Math.round(nowMs() - startMs));
      track('api_cold_start_ms', {
        endpoint: 'health',
        durationMs: durationMs,
        ok: ok
      });
      return { ok: ok, durationMs: durationMs };
    })();

    return warmupPromise;
  }

  function bindGlobalListeners() {
    if (listenersBound || !hasWindow()) {
      return;
    }
    listenersBound = true;

    flushTimerId = setInterval(function () {
      flush(false).catch(function () {});
    }, FLUSH_INTERVAL_MS);
    if (flushTimerId && typeof flushTimerId.unref === 'function') {
      flushTimerId.unref();
    }

    if (hasDocument()) {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') {
          flush(true).catch(function () {});
        }
      });
    }

    window.addEventListener('pagehide', function () {
      flush(true).catch(function () {});
    });

    var prevOnError = window.onerror;
    window.onerror = function (message, source, lineno, colno, error) {
      try {
        var srcName = source ? String(source).split('?')[0].split('/').slice(-2).join('/') : '';
        track('client_error', {
          kind: 'onerror',
          message: String((error && error.message) || message || 'Unknown error').slice(0, 200),
          source: srcName.slice(0, 120),
          line: Number(lineno) || 0,
          col: Number(colno) || 0
        });
      } catch (_err) {
        /* isolate telemetry error */
      }
      if (typeof prevOnError === 'function') {
        return prevOnError.apply(this, arguments);
      }
      return false;
    };

    window.addEventListener('unhandledrejection', function (event) {
      try {
        var reason = event && event.reason;
        var msg = reason && reason.message ? reason.message : String(reason || 'Unhandled promise rejection');
        track('client_error', {
          kind: 'unhandledrejection',
          message: msg.slice(0, 200)
        });
      } catch (_err) {
        /* isolate telemetry error */
      }
    });
  }

  bindGlobalListeners();

  var StrictAppTelemetry = {
    track: track,
    emit: track,
    flush: flush,
    warmupHealth: warmupHealth,
    getSessionId: getSessionId,
    getPlatform: detectPlatform,
    getQueue: readQueue,
    clearQueue: clearQueue,
    sanitizeProps: function (props) {
      return sanitizeProps(props, 0, false);
    },
    resolveTelemetryUrl: resolveTelemetryUrl,
    resolveHealthUrl: resolveHealthUrl
  };

  globalScope.StrictAppTelemetry = StrictAppTelemetry;
  if (hasWindow()) {
    window.StrictAppTelemetry = StrictAppTelemetry;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = StrictAppTelemetry;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
