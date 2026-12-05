/* ==========================================================================
   StrictAI Privacy-First Landing Telemetry SDK
   - Anonymous sessionId (sess_...) in sessionStorage, platform: 'web_landing'
   - Strict client-side PII sanitizer (blocks PII keys, caps strings to 64 chars)
   - Offline queue persisted in localStorage (max 50 events)
   - Flushes every 10000ms and on visibilitychange(hidden) / pagehide
   - Auto-hooks window error & unhandledrejection -> client_error
   - Auto-emits landing_view on load
   Zero emojis, zero external dependencies.
   ========================================================================== */
(function () {
  'use strict';

  var SESSION_KEY = 'strictai_telemetry_session_id';
  var QUEUE_KEY = 'strictai_telemetry_queue_v1';
  var ENDPOINT = '/api/telemetry';
  var PLATFORM = 'web_landing';
  var MAX_QUEUE = 50;
  var FLUSH_INTERVAL_MS = 10000;
  var MAX_STR_LEN = 64;

  var PII_KEY_RE = /email|name|phone|password|pin|token|key|prompt|message|chat|text/i;
  var EMAIL_VALUE_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

  var flushTimer = null;
  var initialized = false;

  function generateSessionId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return 'sess_' + window.crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      }
      if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        var bytes = new Uint8Array(8);
        window.crypto.getRandomValues(bytes);
        var hex = '';
        for (var i = 0; i < bytes.length; i++) {
          hex += ('0' + bytes[i].toString(16)).slice(-2);
        }
        return 'sess_' + hex;
      }
    } catch (_err) {
      /* fallback below */
    }
    var rand = Math.random().toString(36).slice(2, 10);
    var ts = Date.now().toString(36);
    return 'sess_' + ts + rand;
  }

  function getSessionId() {
    try {
      var existing = window.sessionStorage.getItem(SESSION_KEY);
      if (existing && /^sess_[a-zA-Z0-9_-]{6,48}$/.test(existing)) {
        return existing;
      }
      var created = generateSessionId();
      window.sessionStorage.setItem(SESSION_KEY, created);
      return created;
    } catch (_err) {
      return generateSessionId();
    }
  }

  function sanitizeString(val, maxLen) {
    var limit = typeof maxLen === 'number' && maxLen > 0 ? maxLen : MAX_STR_LEN;
    var s = String(val === undefined || val === null ? '' : val)
      .replace(/[\r\n\t]+/g, ' ')
      .trim();
    if (EMAIL_VALUE_RE.test(s)) {
      return '[redacted]';
    }
    if (s.length > limit) {
      return s.slice(0, limit);
    }
    return s;
  }

  function sanitizeProps(rawProps) {
    var clean = {};
    if (!rawProps || typeof rawProps !== 'object' || Array.isArray(rawProps)) {
      return clean;
    }
    var keys = Object.keys(rawProps);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!k || PII_KEY_RE.test(k)) {
        continue;
      }
      var val = rawProps[k];
      if (val === null || val === undefined) {
        continue;
      }
      var t = typeof val;
      if (t === 'string') {
        clean[sanitizeString(k, 32)] = sanitizeString(val, MAX_STR_LEN);
      } else if (t === 'number') {
        if (Number.isFinite(val)) {
          clean[sanitizeString(k, 32)] = val;
        }
      } else if (t === 'boolean') {
        clean[sanitizeString(k, 32)] = val;
      }
    }
    return clean;
  }

  function sanitizeFileRef(raw) {
    if (!raw || typeof raw !== 'string') return 'unknown';
    var withoutQuery = raw.split('?')[0].split('#')[0];
    var parts = withoutQuery.split('/');
    var tail = parts[parts.length - 1] || withoutQuery;
    return sanitizeString(tail, MAX_STR_LEN) || 'unknown';
  }

  function readQueue() {
    try {
      var raw = window.localStorage.getItem(QUEUE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(-MAX_QUEUE) : [];
    } catch (_err) {
      return [];
    }
  }

  function writeQueue(queue) {
    try {
      var capped = Array.isArray(queue) ? queue.slice(-MAX_QUEUE) : [];
      if (capped.length === 0) {
        window.localStorage.removeItem(QUEUE_KEY);
      } else {
        window.localStorage.setItem(QUEUE_KEY, JSON.stringify(capped));
      }
    } catch (_err) {
      /* ignore storage quota errors */
    }
  }

  function requeueBatch(batch) {
    if (!Array.isArray(batch) || batch.length === 0) return;
    var current = readQueue();
    var merged = batch.concat(current);
    if (merged.length > MAX_QUEUE) {
      merged = merged.slice(merged.length - MAX_QUEUE);
    }
    writeQueue(merged);
  }

  function sendPayload(batch) {
    var payload = JSON.stringify({ events: batch });
    var beaconSent = false;

    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        var blob = new Blob([payload], { type: 'application/json' });
        beaconSent = navigator.sendBeacon(ENDPOINT, blob);
      } catch (_err) {
        beaconSent = false;
      }
    }

    if (beaconSent) {
      return;
    }

    if (typeof window.fetch === 'function') {
      try {
        window
          .fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: true
          })
          .then(function (res) {
            if (!res || !res.ok) {
              if (res && res.status >= 500) {
                requeueBatch(batch);
              }
            }
          })
          .catch(function () {
            requeueBatch(batch);
          });
      } catch (_err) {
        requeueBatch(batch);
      }
    }
  }

  function flush() {
    var queue = readQueue();
    if (!queue.length) return;
    var batch = queue.slice(0, MAX_QUEUE);
    writeQueue(queue.slice(batch.length));
    sendPayload(batch);
  }

  function track(eventName, props) {
    var cleanEvent = sanitizeString(eventName, 48);
    if (!cleanEvent) return;

    var entry = {
      event: cleanEvent,
      ts: Date.now(),
      sessionId: getSessionId(),
      platform: PLATFORM,
      props: sanitizeProps(props)
    };

    var queue = readQueue();
    queue.push(entry);
    if (queue.length > MAX_QUEUE) {
      queue = queue.slice(queue.length - MAX_QUEUE);
    }
    writeQueue(queue);
  }

  function bindLifecycle() {
    if (initialized) return;
    initialized = true;

    window.addEventListener('error', function (evt) {
      var errType = 'Error';
      if (evt && evt.error && evt.error.name) {
        errType = sanitizeString(evt.error.name, 48);
      }
      track('client_error', {
        kind: 'window_error',
        errType: errType,
        file: sanitizeFileRef(evt && evt.filename ? evt.filename : ''),
        line: evt && typeof evt.lineno === 'number' ? evt.lineno : 0,
        col: evt && typeof evt.colno === 'number' ? evt.colno : 0
      });
    });

    window.addEventListener('unhandledrejection', function (evt) {
      var reason = evt ? evt.reason : null;
      var errType = 'UnhandledRejection';
      if (reason && typeof reason === 'object' && reason.name) {
        errType = sanitizeString(reason.name, 48);
      } else if (typeof reason === 'string') {
        errType = 'StringRejection';
      }
      track('client_error', {
        kind: 'unhandled_rejection',
        errType: errType,
        file: sanitizeFileRef(window.location ? window.location.pathname : ''),
        line: 0,
        col: 0
      });
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        flush();
      }
    });

    window.addEventListener('pagehide', function () {
      flush();
    });

    flushTimer = window.setInterval(flush, FLUSH_INTERVAL_MS);

    var emitLandingView = function () {
      var path = window.location && window.location.pathname ? window.location.pathname : '/';
      var theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      track('landing_view', {
        path: sanitizeString(path, 64),
        theme: theme
      });
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', emitLandingView);
    } else {
      emitLandingView();
    }
  }

  bindLifecycle();

  window.StrictTelemetry = {
    track: track,
    flush: flush,
    getSessionId: getSessionId,
    _sanitizeProps: sanitizeProps
  };
})();
