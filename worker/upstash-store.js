/**
 * StrictAI Upstash Redis REST Store & KV Rate-Limit Adapter
 *
 * Provides persistent storage over Upstash Redis REST API (with 30-day TTL)
 * and transparent in-memory fallback when Upstash credentials are absent or
 * temporarily unreachable.
 *
 * Zero external dependencies. Zero emojis. Node 20+ & Worker ESM compatible.
 */

const TTL_30_DAYS_SECONDS = 2592000;
const DEFAULT_TIMEOUT_MS = 5000;
const MAX_MEMORY_ENTRIES = 10000;
const MAX_MEMORY_ERRORS = 500;
const MAX_MEMORY_SESSIONS_PER_DAY = 50000;

function resolveFetch(env = {}, options = {}) {
  if (typeof options?.fetchImpl === 'function') return options.fetchImpl;
  if (typeof env?.fetchImpl === 'function') return env.fetchImpl;
  if (typeof env?.FETCH_IMPL === 'function') return env.FETCH_IMPL;
  if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis);
  return null;
}

function normalizeRedisUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return trimmed;
  } catch {
    return '';
  }
}

function normalizeToken(rawToken) {
  if (typeof rawToken !== 'string') return '';
  return rawToken.trim();
}

function normalizeUtcDay(utcDay) {
  if (typeof utcDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(utcDay.trim())) {
    return utcDay.trim();
  }
  return new Date().toISOString().slice(0, 10);
}

function toFiniteNonNegInt(value, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.round(parsed);
    }
  }
  return fallback;
}

function cloneJson(value) {
  if (value === null || value === undefined) return value;
  return JSON.parse(JSON.stringify(value));
}

function sanitizeShortText(value, fallback, maxLen = 160) {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  return cleaned ? cleaned.slice(0, maxLen) : fallback;
}

function pruneTtlMap(map, nowMs = Date.now()) {
  for (const [key, entry] of map.entries()) {
    if (entry.expiresAtMs !== null && entry.expiresAtMs <= nowMs) {
      map.delete(key);
    }
  }
  while (map.size >= MAX_MEMORY_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function pruneSimpleMap(map, maxEntries = MAX_MEMORY_ENTRIES) {
  while (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function createRestExecutor(env = {}, options = {}) {
  const baseUrl = normalizeRedisUrl(env?.UPSTASH_REDIS_REST_URL);
  const token = normalizeToken(env?.UPSTASH_REDIS_REST_TOKEN);
  const fetchImpl = resolveFetch(env, options);
  const timeoutMs =
    Number.isFinite(options?.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;

  const isConfigured = Boolean(baseUrl && token && fetchImpl);

  async function postJson(endpoint, payload) {
    if (!isConfigured) {
      return { ok: false, error: 'upstash_unconfigured' };
    }

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = null;
    if (controller) {
      timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // Ignore abort failure
        }
      }, timeoutMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
    }

    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        ...(controller ? { signal: controller.signal } : {})
      });

      if (!res || !res.ok) {
        return { ok: false, error: `upstash_http_${res ? res.status : 'unknown'}` };
      }

      const data = await res.json();
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? String(err.message) : 'upstash_network_error'
      };
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
  }

  async function command(cmdArray) {
    const response = await postJson(baseUrl, cmdArray);
    if (!response.ok) return { ok: false, error: response.error };
    const body = response.data;
    if (!body || typeof body !== 'object' || body.error) {
      return { ok: false, error: body?.error || 'upstash_command_error' };
    }
    return { ok: true, result: body.result };
  }

  async function pipeline(commands) {
    if (!Array.isArray(commands) || commands.length === 0) {
      return { ok: true, results: [] };
    }
    const response = await postJson(`${baseUrl}/pipeline`, commands);
    if (!response.ok) return { ok: false, error: response.error };
    if (!Array.isArray(response.data)) {
      return { ok: false, error: 'upstash_invalid_pipeline_response' };
    }
    for (const item of response.data) {
      if (item && typeof item === 'object' && item.error) {
        return { ok: false, error: String(item.error) };
      }
    }
    return {
      ok: true,
      results: response.data.map((item) => (item && typeof item === 'object' ? item.result : undefined))
    };
  }

  return {
    isConfigured,
    baseUrl,
    command,
    pipeline
  };
}

function parseHgetallResult(raw) {
  const out = {};
  if (!raw) return out;
  if (Array.isArray(raw)) {
    for (let i = 0; i + 1 < raw.length; i += 2) {
      out[String(raw[i])] = raw[i + 1];
    }
    return out;
  }
  if (typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Creates a Cloudflare KV-compatible adapter backed by Upstash Redis REST
 * with automatic TTL-aware in-memory fallback.
 */
export function createUpstashRateLimitKV(env = {}, options = {}) {
  const rest = createRestExecutor(env, options);
  const memoryKv = new Map();

  function memoryGet(key) {
    const entry = memoryKv.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs !== null && entry.expiresAtMs <= Date.now()) {
      memoryKv.delete(key);
      return null;
    }
    return entry.value;
  }

  function memoryPut(key, value, expirationTtl) {
    pruneTtlMap(memoryKv);
    const ttl = Number(expirationTtl);
    const expiresAtMs = Number.isFinite(ttl) && ttl > 0 ? Date.now() + Math.ceil(ttl) * 1000 : null;
    memoryKv.set(key, { value: String(value), expiresAtMs });
  }

  return {
    async get(key) {
      const k = String(key);
      if (rest.isConfigured) {
        const res = await rest.command(['GET', k]);
        if (res.ok) {
          if (res.result === null || res.result === undefined) return null;
          return String(res.result);
        }
      }
      return memoryGet(k);
    },

    async put(key, value, putOptions = {}) {
      const k = String(key);
      const val = String(value);
      const rawTtl = putOptions && typeof putOptions === 'object' ? putOptions.expirationTtl : undefined;
      const ttl = Number(rawTtl);
      const hasTtl = Number.isFinite(ttl) && ttl > 0;

      memoryPut(k, val, hasTtl ? ttl : undefined);

      if (rest.isConfigured) {
        const cmd = hasTtl
          ? ['SET', k, val, 'EX', Math.ceil(ttl)]
          : ['SET', k, val];
        const res = await rest.command(cmd);
        if (!res || !res.ok) {
          console.error('[upstash-kv] PUT failed, retained in memory fallback:', res?.error || 'unknown');
          return { ok: false, fallback: true, error: res?.error || 'upstash_put_failed' };
        }
        return { ok: true };
      }
      return { ok: true, backend: 'memory' };
    },

    async incr(key, expirationTtlSeconds = 172800) {
      const k = String(key);
      const ttl = Number(expirationTtlSeconds);
      const ttlSec = Number.isFinite(ttl) && ttl > 0 ? Math.ceil(ttl) : 172800;

      if (rest.isConfigured) {
        const res = await rest.pipeline([
          ['INCR', k],
          ['EXPIRE', k, ttlSec, 'NX']
        ]);
        if (res.ok && Array.isArray(res.results)) {
          const count = Number(res.results[0]);
          if (Number.isFinite(count)) {
            memoryPut(k, String(count), ttlSec);
            return count;
          }
        }
      }

      const prevRaw = memoryGet(k);
      const prev = prevRaw ? Number.parseInt(String(prevRaw), 10) || 0 : 0;
      const next = prev + 1;
      memoryPut(k, String(next), ttlSec);
      return next;
    }
  };
}

/**
 * Creates the unified Upstash store for telemetry, AI gateway metrics,
 * StrictPass orders, and Monobank invoice idempotency locks.
 */
export function createUpstashStore(env = {}, options = {}) {
  const rest = createRestExecutor(env, options);
  const persistent = rest.isConfigured;
  const backend = persistent ? 'upstash-redis' : 'memory';

  // In-memory mirrors / fallbacks (bounded)
  const memoryTelemetryByDay = new Map();
  const memoryAiGatewayByDay = new Map();
  const memoryPublicTotals = {
    anticheatChecks: 0,
    jailbreaksBlocked: 0,
    tutorMessages: 0,
    gwTotal: 0,
    photoScans: 0
  };
  const memoryOrders = new Map();
  const memoryInvoiceToOrderId = new Map();
  const memoryRecentOrderIds = [];
  const memoryProcessedInvoices = new Map();
  const memoryInvoiceLeases = new Map();
  const fallbackOnlyOrderIds = new Set();
  const fallbackOnlyInvoiceIds = new Set();

  function getOrCreateMemoryTelemetryDay(day) {
    let entry = memoryTelemetryByDay.get(day);
    if (!entry) {
      pruneSimpleMap(memoryTelemetryByDay, 60);
      entry = {
        totalEvents: 0,
        events: {},
        platforms: { web_landing: 0, web_pwa: 0, android_apk: 0, ios_ipa: 0 },
        sessions: new Set(),
        coldStartSumMs: 0,
        coldStartCount: 0,
        errorCount: 0,
        errors: new Map()
      };
      memoryTelemetryByDay.set(day, entry);
    }
    return entry;
  }

  function getOrCreateMemoryGatewayDay(day) {
    let entry = memoryAiGatewayByDay.get(day);
    if (!entry) {
      pruneSimpleMap(memoryAiGatewayByDay, 60);
      entry = {
        e1: 0,
        e2: 0,
        e3: 0,
        liveOk: 0,
        fallbacks: 0,
        photoScans: 0,
        latencySum: 0,
        latencyCount: 0,
        total: 0
      };
      memoryAiGatewayByDay.set(day, entry);
    }
    return entry;
  }

  function updateMemoryOrderIndex(order, seqMs) {
    const id = order.orderId;
    const existingIdx = memoryRecentOrderIds.findIndex((item) => item.orderId === id);
    if (existingIdx !== -1) {
      memoryRecentOrderIds.splice(existingIdx, 1);
    }
    memoryRecentOrderIds.unshift({ orderId: id, scoreMs: seqMs });
    memoryRecentOrderIds.sort((a, b) => b.scoreMs - a.scoreMs);
    if (memoryRecentOrderIds.length > MAX_MEMORY_ENTRIES) {
      memoryRecentOrderIds.length = MAX_MEMORY_ENTRIES;
    }
  }

  return {
    getHealthStatus() {
      return {
        persistent,
        backend
      };
    },

    async recordTelemetryBatch(utcDay, events) {
      const day = normalizeUtcDay(utcDay);
      if (!Array.isArray(events) || events.length === 0) {
        return { ok: true, accepted: 0, persistent, backend };
      }

      const dayMem = getOrCreateMemoryTelemetryDay(day);
      const eventCounts = new Map();
      const platformCounts = new Map();
      const sessionIds = new Set();
      const errorCounts = new Map();
      let totalEventsDelta = 0;
      let coldStartSumDelta = 0;
      let coldStartCountDelta = 0;
      let errorCountDelta = 0;

      for (const ev of events) {
        if (!ev || typeof ev !== 'object') continue;
        const eventName = typeof ev.event === 'string' ? ev.event.trim() : '';
        if (!eventName) continue;

        totalEventsDelta += 1;
        dayMem.totalEvents += 1;

        eventCounts.set(eventName, (eventCounts.get(eventName) || 0) + 1);
        dayMem.events[eventName] = (dayMem.events[eventName] || 0) + 1;

        const platform = typeof ev.platform === 'string' ? ev.platform.trim() : '';
        if (platform) {
          platformCounts.set(platform, (platformCounts.get(platform) || 0) + 1);
          dayMem.platforms[platform] = (dayMem.platforms[platform] || 0) + 1;
        }

        const sessionId = typeof ev.sessionId === 'string' ? ev.sessionId.trim() : '';
        if (sessionId) {
          sessionIds.add(sessionId);
          if (dayMem.sessions.size < MAX_MEMORY_SESSIONS_PER_DAY) {
            dayMem.sessions.add(sessionId);
          }
        }

        let coldStartMs = null;
        if (typeof ev.coldStartMs === 'number' && Number.isFinite(ev.coldStartMs) && ev.coldStartMs >= 0) {
          coldStartMs = Math.round(ev.coldStartMs);
        } else if (eventName === 'api_cold_start_ms' && ev.props && typeof ev.props === 'object') {
          const rawMs = ev.props.ms ?? ev.props.durationMs ?? ev.props.coldStartMs ?? ev.props.value;
          if (typeof rawMs === 'number' && Number.isFinite(rawMs) && rawMs >= 0 && rawMs <= 300000) {
            coldStartMs = Math.round(rawMs);
          }
        }
        if (coldStartMs !== null) {
          coldStartSumDelta += coldStartMs;
          coldStartCountDelta += 1;
          dayMem.coldStartSumMs += coldStartMs;
          dayMem.coldStartCount += 1;
        }

        let errorSignature = null;
        if (ev.clientError && typeof ev.clientError === 'object') {
          const src = sanitizeShortText(ev.clientError.source, 'unknown');
          const msg = sanitizeShortText(ev.clientError.message, 'unknown_error');
          errorSignature = `${src}::${msg}`;
        } else if (eventName === 'client_error') {
          const props = ev.props && typeof ev.props === 'object' ? ev.props : {};
          const src = sanitizeShortText(props.source ?? props.file, 'unknown');
          const msg = sanitizeShortText(props.message ?? props.error ?? props.errType, 'unknown_error');
          errorSignature = `${src}::${msg}`;
        }
        if (errorSignature) {
          errorCountDelta += 1;
          dayMem.errorCount += 1;
          errorCounts.set(errorSignature, (errorCounts.get(errorSignature) || 0) + 1);
          if (dayMem.errors.has(errorSignature) || dayMem.errors.size < MAX_MEMORY_ERRORS) {
            dayMem.errors.set(errorSignature, (dayMem.errors.get(errorSignature) || 0) + 1);
          }
        }
      }

      if (totalEventsDelta === 0) {
        return { ok: true, accepted: 0, persistent, backend };
      }

      const anticheatDelta =
        (eventCounts.get('nmt_exam_started') || 0) + (eventCounts.get('anticheat_violation') || 0);
      const tutorMessagesDelta = eventCounts.get('tutor_message_sent') || 0;
      memoryPublicTotals.anticheatChecks += anticheatDelta;
      memoryPublicTotals.tutorMessages += tutorMessagesDelta;

      if (!persistent) {
        return { ok: true, accepted: totalEventsDelta, persistent: false, backend: 'memory' };
      }

      const hashKey = `strictai:telemetry:${day}`;
      const sessionsKey = `strictai:telemetry:${day}:sessions`;
      const errorsKey = `strictai:telemetry:${day}:errors`;
      const publicTotalsKey = 'strictai:public_stats:totals';
      const cmds = [['HINCRBY', hashKey, 'totalEvents', totalEventsDelta]];

      for (const [evName, count] of eventCounts.entries()) {
        cmds.push(['HINCRBY', hashKey, `event:${evName}`, count]);
      }
      for (const [plat, count] of platformCounts.entries()) {
        cmds.push(['HINCRBY', hashKey, `platform:${plat}`, count]);
      }
      if (coldStartCountDelta > 0) {
        cmds.push(['HINCRBY', hashKey, 'coldStartSumMs', coldStartSumDelta]);
        cmds.push(['HINCRBY', hashKey, 'coldStartCount', coldStartCountDelta]);
      }
      if (errorCountDelta > 0) {
        cmds.push(['HINCRBY', hashKey, 'errorCount', errorCountDelta]);
      }
      cmds.push(['EXPIRE', hashKey, TTL_30_DAYS_SECONDS]);

      if (anticheatDelta > 0) {
        cmds.push(['HINCRBY', publicTotalsKey, 'anticheatChecks', anticheatDelta]);
      }
      if (tutorMessagesDelta > 0) {
        cmds.push(['HINCRBY', publicTotalsKey, 'tutorMessages', tutorMessagesDelta]);
      }

      if (sessionIds.size > 0) {
        cmds.push(['SADD', sessionsKey, ...Array.from(sessionIds)]);
        cmds.push(['EXPIRE', sessionsKey, TTL_30_DAYS_SECONDS]);
      }

      if (errorCounts.size > 0) {
        for (const [errSig, count] of errorCounts.entries()) {
          cmds.push(['HINCRBY', errorsKey, errSig, count]);
        }
        cmds.push(['EXPIRE', errorsKey, TTL_30_DAYS_SECONDS]);
      }

      const res = await rest.pipeline(cmds);
      if (!res.ok) {
        return {
          ok: true,
          accepted: totalEventsDelta,
          persistent: false,
          fallback: true,
          backend: 'memory'
        };
      }

      return {
        ok: true,
        accepted: totalEventsDelta,
        persistent: true,
        backend: 'upstash-redis'
      };
    },

    async recordAiGatewayStat(utcDay, stat = {}) {
      const day = normalizeUtcDay(utcDay);
      const input = stat && typeof stat === 'object' ? stat : {};

      const e1Delta = toFiniteNonNegInt(
        input.e1 ?? input.E1 ?? input.echelon1Blocks ?? (input.echelon === 1 && input.blocked ? 1 : 0)
      );
      const e2Delta = toFiniteNonNegInt(
        input.e2 ?? input.E2 ?? input.echelon2Blocks ?? (input.echelon === 2 && input.blocked ? 1 : 0)
      );
      const e3Delta = toFiniteNonNegInt(
        input.e3 ?? input.E3 ?? input.echelon3Blocks ?? (input.echelon === 3 && input.blocked ? 1 : 0)
      );
      const liveOkDelta = toFiniteNonNegInt(input.liveOk === true ? 1 : input.liveOk);
      const fallbacksDelta = toFiniteNonNegInt(
        input.fallbacks ?? (input.fallback === true ? 1 : input.fallback)
      );
      const photoScansDelta = toFiniteNonNegInt(
        input.photoScans ?? (input.isPhoto === true ? 1 : 0)
      );

      const rawLatency = input.latencySum ?? input.latencyMs ?? input.latencySumMs;
      const hasLatency = typeof rawLatency === 'number' && Number.isFinite(rawLatency) && rawLatency >= 0;
      const latencySumDelta = hasLatency ? Math.round(rawLatency) : toFiniteNonNegInt(rawLatency);
      const latencyCountDelta = toFiniteNonNegInt(
        input.latencyCount ?? (hasLatency ? 1 : 0)
      );
      const totalDelta = toFiniteNonNegInt(input.total ?? 1, 1);

      const gwMem = getOrCreateMemoryGatewayDay(day);
      gwMem.e1 += e1Delta;
      gwMem.e2 += e2Delta;
      gwMem.e3 += e3Delta;
      gwMem.liveOk += liveOkDelta;
      gwMem.fallbacks += fallbacksDelta;
      gwMem.photoScans += photoScansDelta;
      gwMem.latencySum += latencySumDelta;
      gwMem.latencyCount += latencyCountDelta;
      gwMem.total += totalDelta;

      const blockedDelta = e1Delta + e2Delta + e3Delta;
      memoryPublicTotals.gwTotal += totalDelta;
      memoryPublicTotals.jailbreaksBlocked += blockedDelta;
      memoryPublicTotals.photoScans += photoScansDelta;

      if (!persistent) {
        return { ok: true, persistent: false, backend: 'memory' };
      }

      const key = `strictai:aigateway:${day}`;
      const publicTotalsKey = 'strictai:public_stats:totals';
      const cmds = [];
      if (totalDelta > 0) {
        cmds.push(['HINCRBY', key, 'total', totalDelta]);
        cmds.push(['HINCRBY', publicTotalsKey, 'gwTotal', totalDelta]);
      }
      if (e1Delta > 0) cmds.push(['HINCRBY', key, 'E1', e1Delta]);
      if (e2Delta > 0) cmds.push(['HINCRBY', key, 'E2', e2Delta]);
      if (e3Delta > 0) cmds.push(['HINCRBY', key, 'E3', e3Delta]);
      if (blockedDelta > 0) cmds.push(['HINCRBY', publicTotalsKey, 'jailbreaksBlocked', blockedDelta]);
      if (liveOkDelta > 0) cmds.push(['HINCRBY', key, 'liveOk', liveOkDelta]);
      if (fallbacksDelta > 0) cmds.push(['HINCRBY', key, 'fallbacks', fallbacksDelta]);
      if (photoScansDelta > 0) {
        cmds.push(['HINCRBY', key, 'photoScans', photoScansDelta]);
        cmds.push(['HINCRBY', publicTotalsKey, 'photoScans', photoScansDelta]);
      }
      if (latencySumDelta > 0) cmds.push(['HINCRBY', key, 'latencySum', latencySumDelta]);
      if (latencyCountDelta > 0) cmds.push(['HINCRBY', key, 'latencyCount', latencyCountDelta]);
      cmds.push(['EXPIRE', key, TTL_30_DAYS_SECONDS]);

      const res = await rest.pipeline(cmds);
      if (!res.ok) {
        return { ok: true, persistent: false, fallback: true, backend: 'memory' };
      }
      return { ok: true, persistent: true, backend: 'upstash-redis' };
    },

    async getTelemetrySummary(utcDay) {
      const day = normalizeUtcDay(utcDay);

      if (persistent) {
        const hashKey = `strictai:telemetry:${day}`;
        const sessionsKey = `strictai:telemetry:${day}:sessions`;
        const errorsKey = `strictai:telemetry:${day}:errors`;
        const gwKey = `strictai:aigateway:${day}`;

        const res = await rest.pipeline([
          ['HGETALL', hashKey],
          ['SCARD', sessionsKey],
          ['HGETALL', errorsKey],
          ['HGETALL', gwKey]
        ]);

        if (res.ok && Array.isArray(res.results)) {
          const telHash = parseHgetallResult(res.results[0]);
          const uniqueSessions = toFiniteNonNegInt(res.results[1]);
          const errHash = parseHgetallResult(res.results[2]);
          const gwHash = parseHgetallResult(res.results[3]);

          const funnel = {};
          const platforms = { web_landing: 0, web_pwa: 0, android_apk: 0, ios_ipa: 0 };
          for (const [k, v] of Object.entries(telHash)) {
            if (k.startsWith('event:')) {
              funnel[k.slice(6)] = toFiniteNonNegInt(v);
            } else if (k.startsWith('platform:')) {
              platforms[k.slice(9)] = toFiniteNonNegInt(v);
            }
          }

          const coldStartSumMs = toFiniteNonNegInt(telHash.coldStartSumMs);
          const coldStartCount = toFiniteNonNegInt(telHash.coldStartCount);
          const topClientErrors = Object.entries(errHash)
            .map(([sig, count]) => {
              const sep = sig.indexOf('::');
              return {
                source: sep >= 0 ? sig.slice(0, sep) : 'unknown',
                message: sep >= 0 ? sig.slice(sep + 2) : sig,
                count: toFiniteNonNegInt(count)
              };
            })
            .sort((a, b) => b.count - a.count)
            .slice(0, 10);

          const latencySum = toFiniteNonNegInt(gwHash.latencySum);
          const latencyCount = toFiniteNonNegInt(gwHash.latencyCount);
          const gwTotal = toFiniteNonNegInt(gwHash.total);

          return {
            utcDay: day,
            persistent: true,
            backend: 'upstash-redis',
            totalEvents: toFiniteNonNegInt(telHash.totalEvents),
            uniqueSessions,
            funnel,
            platforms,
            coldStartSumMs,
            coldStartCount,
            coldStartAvgMs: coldStartCount > 0 ? Math.round(coldStartSumMs / coldStartCount) : 0,
            errorCount: toFiniteNonNegInt(telHash.errorCount),
            topClientErrors,
            aiGateway: {
              total: gwTotal,
              photoScans: toFiniteNonNegInt(gwHash.photoScans),
              e1: toFiniteNonNegInt(gwHash.E1 ?? gwHash.e1),
              e2: toFiniteNonNegInt(gwHash.E2 ?? gwHash.e2),
              e3: toFiniteNonNegInt(gwHash.E3 ?? gwHash.e3),
              liveOk: toFiniteNonNegInt(gwHash.liveOk),
              fallbacks: toFiniteNonNegInt(gwHash.fallbacks),
              latencySum,
              latencyCount,
              avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0
            }
          };
        }
      }

      const dayMem = memoryTelemetryByDay.get(day);
      const gwMem = memoryAiGatewayByDay.get(day);
      const topErrors = dayMem
        ? Array.from(dayMem.errors.entries())
            .map(([sig, count]) => {
              const sep = sig.indexOf('::');
              return {
                source: sep >= 0 ? sig.slice(0, sep) : 'unknown',
                message: sep >= 0 ? sig.slice(sep + 2) : sig,
                count
              };
            })
            .sort((a, b) => b.count - a.count)
            .slice(0, 10)
        : [];

      const coldCount = dayMem ? dayMem.coldStartCount : 0;
      const coldSum = dayMem ? dayMem.coldStartSumMs : 0;
      const gwLatCount = gwMem ? gwMem.latencyCount : 0;
      const gwLatSum = gwMem ? gwMem.latencySum : 0;

      return {
        utcDay: day,
        persistent: false,
        backend: 'memory',
        totalEvents: dayMem ? dayMem.totalEvents : 0,
        uniqueSessions: dayMem ? dayMem.sessions.size : 0,
        funnel: dayMem ? { ...dayMem.events } : {},
        platforms: dayMem
          ? { web_landing: 0, web_pwa: 0, android_apk: 0, ios_ipa: 0, ...dayMem.platforms }
          : { web_landing: 0, web_pwa: 0, android_apk: 0, ios_ipa: 0 },
        coldStartSumMs: coldSum,
        coldStartCount: coldCount,
        coldStartAvgMs: coldCount > 0 ? Math.round(coldSum / coldCount) : 0,
        errorCount: dayMem ? dayMem.errorCount : 0,
        topClientErrors: topErrors,
        aiGateway: gwMem
          ? {
              total: gwMem.total,
              photoScans: gwMem.photoScans,
              e1: gwMem.e1,
              e2: gwMem.e2,
              e3: gwMem.e3,
              liveOk: gwMem.liveOk,
              fallbacks: gwMem.fallbacks,
              latencySum: gwLatSum,
              latencyCount: gwLatCount,
              avgLatencyMs: gwLatCount > 0 ? Math.round(gwLatSum / gwLatCount) : 0
            }
          : {
              total: 0,
              photoScans: 0,
              e1: 0,
              e2: 0,
              e3: 0,
              liveOk: 0,
              fallbacks: 0,
              latencySum: 0,
              latencyCount: 0,
              avgLatencyMs: 0
            }
      };
    },

    async getPublicStatsTotals() {
      if (persistent) {
        const res = await rest.command(['HGETALL', 'strictai:public_stats:totals']);
        if (res.ok) {
          const hash = parseHgetallResult(res.result);
          const anticheatChecks = toFiniteNonNegInt(hash.anticheatChecks);
          const jailbreaksBlocked = toFiniteNonNegInt(hash.jailbreaksBlocked);
          const gwTotal = toFiniteNonNegInt(hash.gwTotal);
          const tutorMessages = toFiniteNonNegInt(hash.tutorMessages);
          const photoScans = toFiniteNonNegInt(hash.photoScans);
          return {
            persistent: true,
            backend: 'upstash-redis',
            anticheatChecks: Math.max(anticheatChecks, memoryPublicTotals.anticheatChecks),
            jailbreaksBlocked: Math.max(jailbreaksBlocked, memoryPublicTotals.jailbreaksBlocked),
            tutorSessions: Math.max(gwTotal, tutorMessages, memoryPublicTotals.gwTotal, memoryPublicTotals.tutorMessages),
            photoScans: Math.max(photoScans, memoryPublicTotals.photoScans)
          };
        }
      }

      return {
        persistent: false,
        backend: 'memory',
        anticheatChecks: memoryPublicTotals.anticheatChecks,
        jailbreaksBlocked: memoryPublicTotals.jailbreaksBlocked,
        tutorSessions: Math.max(memoryPublicTotals.gwTotal, memoryPublicTotals.tutorMessages),
        photoScans: memoryPublicTotals.photoScans
      };
    },

    async saveOrder(order) {
      if (!order || typeof order !== 'object' || typeof order.orderId !== 'string' || !order.orderId.trim()) {
        return null;
      }

      const cloned = cloneJson(order);
      cloned.orderId = cloned.orderId.trim();
      const scoreMs = Date.parse(cloned.createdAt || '') || Date.now();

      pruneSimpleMap(memoryOrders);
      memoryOrders.set(cloned.orderId, cloned);
      updateMemoryOrderIndex(cloned, scoreMs);

      const invoiceId = typeof cloned.invoiceId === 'string' && cloned.invoiceId.trim()
        ? cloned.invoiceId.trim()
        : '';
      if (invoiceId) {
        pruneSimpleMap(memoryInvoiceToOrderId);
        memoryInvoiceToOrderId.set(invoiceId, cloned.orderId);
      }

      if (!persistent) {
        return cloneJson(cloned);
      }

      const orderKey = `strictai:order:${cloned.orderId}`;
      const recentKey = 'strictai:orders:recent';
      const cmds = [
        ['SET', orderKey, JSON.stringify(cloned), 'EX', TTL_30_DAYS_SECONDS],
        ['ZADD', recentKey, scoreMs, cloned.orderId],
        ['EXPIRE', recentKey, TTL_30_DAYS_SECONDS]
      ];

      if (invoiceId) {
        cmds.push([
          'SET',
          `strictai:invoice_order:${invoiceId}`,
          cloned.orderId,
          'EX',
          TTL_30_DAYS_SECONDS
        ]);
      }

      const res = await rest.pipeline(cmds);
      if (!res.ok) {
        fallbackOnlyOrderIds.add(cloned.orderId);
        if (invoiceId) fallbackOnlyInvoiceIds.add(invoiceId);
      } else {
        fallbackOnlyOrderIds.delete(cloned.orderId);
        if (invoiceId) fallbackOnlyInvoiceIds.delete(invoiceId);
      }

      return cloneJson(cloned);
    },

    async getOrder(orderId) {
      if (typeof orderId !== 'string' || !orderId.trim()) return null;
      const cleanId = orderId.trim();

      if (persistent && !fallbackOnlyOrderIds.has(cleanId)) {
        const res = await rest.command(['GET', `strictai:order:${cleanId}`]);
        if (res.ok) {
          if (res.result === null || res.result === undefined) {
            return null;
          }
          try {
            const parsed = typeof res.result === 'string' ? JSON.parse(res.result) : res.result;
            return parsed && typeof parsed === 'object' ? parsed : null;
          } catch {
            return null;
          }
        }
      }

      const memOrder = memoryOrders.get(cleanId);
      return memOrder ? cloneJson(memOrder) : null;
    },

    async getOrderByInvoiceId(invoiceId) {
      if (typeof invoiceId !== 'string' || !invoiceId.trim()) return null;
      const cleanInv = invoiceId.trim();

      if (persistent && !fallbackOnlyInvoiceIds.has(cleanInv)) {
        const res = await rest.command(['GET', `strictai:invoice_order:${cleanInv}`]);
        if (res.ok) {
          if (typeof res.result === 'string' && res.result.trim()) {
            return this.getOrder(res.result.trim());
          }
          return null;
        }
      }

      const orderId = memoryInvoiceToOrderId.get(cleanInv);
      if (!orderId) return null;
      const memOrder = memoryOrders.get(orderId);
      return memOrder ? cloneJson(memOrder) : null;
    },

    async listRecentOrders(limit = 20) {
      const parsedLimit = Number.parseInt(String(limit ?? 20), 10);
      const safeLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 100) : 20;

      if (persistent) {
        const zres = await rest.command(['ZREVRANGE', 'strictai:orders:recent', 0, safeLimit - 1]);
        if (zres.ok && Array.isArray(zres.result)) {
          if (zres.result.length === 0) {
            if (fallbackOnlyOrderIds.size === 0) return [];
          } else {
            const getCmds = zres.result.map((id) => ['GET', `strictai:order:${String(id)}`]);
            const pres = await rest.pipeline(getCmds);
            if (pres.ok && Array.isArray(pres.results)) {
              const orders = [];
              for (const rawItem of pres.results) {
                if (typeof rawItem === 'string' && rawItem) {
                  try {
                    const parsed = JSON.parse(rawItem);
                    if (parsed && typeof parsed === 'object') orders.push(parsed);
                  } catch {
                    // Skip malformed record
                  }
                }
              }
              return orders;
            }
          }
        }
      }

      const out = [];
      for (const item of memoryRecentOrderIds) {
        if (out.length >= safeLimit) break;
        const ord = memoryOrders.get(item.orderId);
        if (ord) out.push(cloneJson(ord));
      }
      return out;
    },

    async markInvoiceProcessed(invoiceId) {
      if (typeof invoiceId !== 'string' || !invoiceId.trim()) return false;
      const cleanInv = invoiceId.trim();

      if (persistent) {
        const res = await rest.command([
          'SET',
          `strictai:invoice:done:${cleanInv}`,
          '1',
          'EX',
          TTL_30_DAYS_SECONDS,
          'NX'
        ]);
        if (res.ok) {
          pruneTtlMap(memoryProcessedInvoices);
          memoryProcessedInvoices.set(cleanInv, {
            value: '1',
            expiresAtMs: Date.now() + TTL_30_DAYS_SECONDS * 1000
          });
          return res.result === 'OK';
        }
      }

      pruneTtlMap(memoryProcessedInvoices);
      const existing = memoryProcessedInvoices.get(cleanInv);
      if (existing && (existing.expiresAtMs === null || existing.expiresAtMs > Date.now())) {
        return false;
      }
      memoryProcessedInvoices.set(cleanInv, {
        value: '1',
        expiresAtMs: Date.now() + TTL_30_DAYS_SECONDS * 1000
      });
      return true;
    },

    async isInvoiceProcessed(invoiceId) {
      if (typeof invoiceId !== 'string' || !invoiceId.trim()) return false;
      const cleanInv = invoiceId.trim();

      if (persistent) {
        const res = await rest.command(['GET', `strictai:invoice:done:${cleanInv}`]);
        if (res.ok) {
          const processed = res.result !== null && res.result !== undefined;
          if (processed) {
            pruneTtlMap(memoryProcessedInvoices);
            memoryProcessedInvoices.set(cleanInv, {
              value: '1',
              expiresAtMs: Date.now() + TTL_30_DAYS_SECONDS * 1000
            });
          }
          return processed;
        }
      }

      const entry = memoryProcessedInvoices.get(cleanInv);
      if (!entry) return false;
      if (entry.expiresAtMs !== null && entry.expiresAtMs <= Date.now()) {
        memoryProcessedInvoices.delete(cleanInv);
        return false;
      }
      return true;
    },

    async acquireInvoiceProcessingLease(invoiceId, ttlSeconds = 60) {
      if (typeof invoiceId !== 'string' || !invoiceId.trim()) return false;
      const cleanInv = invoiceId.trim();
      const ttl = Number.isFinite(Number(ttlSeconds)) && Number(ttlSeconds) > 0
        ? Math.ceil(Number(ttlSeconds))
        : 60;

      if (persistent) {
        const res = await rest.command([
          'SET',
          `strictai:invoice:lock:${cleanInv}`,
          '1',
          'EX',
          ttl,
          'NX'
        ]);
        if (res.ok) {
          if (res.result === 'OK') {
            pruneTtlMap(memoryInvoiceLeases);
            memoryInvoiceLeases.set(cleanInv, {
              value: '1',
              expiresAtMs: Date.now() + ttl * 1000
            });
            return true;
          }
          return false;
        }
      }

      pruneTtlMap(memoryInvoiceLeases);
      const existing = memoryInvoiceLeases.get(cleanInv);
      if (existing && (existing.expiresAtMs === null || existing.expiresAtMs > Date.now())) {
        return false;
      }
      memoryInvoiceLeases.set(cleanInv, {
        value: '1',
        expiresAtMs: Date.now() + ttl * 1000
      });
      return true;
    },

    async releaseInvoiceProcessingLease(invoiceId) {
      if (typeof invoiceId !== 'string' || !invoiceId.trim()) return false;
      const cleanInv = invoiceId.trim();
      memoryInvoiceLeases.delete(cleanInv);

      if (persistent) {
        await rest.command(['DEL', `strictai:invoice:lock:${cleanInv}`]).catch(() => {});
      }
      return true;
    }
  };
}
