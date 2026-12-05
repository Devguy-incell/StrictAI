import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleTutorRequest } from './worker/llm-proxy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const REAL_ROOT_DIR = fs.realpathSync(ROOT_DIR);

const PORT = Number(process.env.PORT) || 8080;
const HOST = '0.0.0.0';
const MAX_BODY_BYTES = 65536;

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

function buildGatewayEnv() {
  const origins = new Set([
    'https://strictai.onrender.com',
    'capacitor://localhost',
    'https://localhost',
    'http://localhost:8080',
    'http://127.0.0.1:8080',
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`
  ]);

  const addOrigins = (raw) => {
    if (typeof raw !== 'string') return;
    for (const part of raw.split(',')) {
      const normalized = part.trim().replace(/\/+$/, '');
      if (normalized) origins.add(normalized);
    }
  };

  addOrigins(process.env.ALLOWED_ORIGINS);
  addOrigins(process.env.RENDER_EXTERNAL_URL);

  return {
    GEMINI_API_KEYS: process.env.GEMINI_API_KEYS || '',
    GUARDRAIL_MODEL: process.env.GUARDRAIL_MODEL || 'gemini-3.5-flash-lite',
    TUTOR_MODEL: process.env.TUTOR_MODEL || 'gemini-3.5-flash-lite',
    DEMO_DAILY_LIMIT: process.env.DEMO_DAILY_LIMIT || '25',
    ALLOW_CLIENT_TIER_HINT: process.env.ALLOW_CLIENT_TIER_HINT ?? 'true',
    ALLOWED_ORIGINS: Array.from(origins).join(',')
  };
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

function sendJson(res, statusCode, payload, sendBody = true) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': 'no-store'
  });
  res.end(sendBody ? body : undefined);
}

function sendText(res, statusCode, text, sendBody = true) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': 'no-store'
  });
  res.end(sendBody ? text : undefined);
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

async function handleApiTutor(req, res) {
  const method = (req.method || 'GET').toUpperCase();
  let bodyBuf = null;
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    try {
      bodyBuf = await readRequestBody(req, MAX_BODY_BYTES);
    } catch (err) {
      if (err && err.code === 'PAYLOAD_TOO_LARGE') {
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
    if (typeof val === 'string') {
      headers.set(key, val);
    } else if (Array.isArray(val)) {
      headers.set(key, val.join(', '));
    }
  }

  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = typeof protoHeader === 'string' && protoHeader.trim()
    ? protoHeader.split(',')[0].trim()
    : 'http';
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  const requestUrl = `${proto}://${host}${req.url || '/api/tutor'}`;

  const webReq = new Request(requestUrl, {
    method,
    headers,
    body: bodyBuf && bodyBuf.length > 0 ? bodyBuf : undefined
  });

  const webRes = await handleTutorRequest(webReq, buildGatewayEnv());
  const outHeaders = {};
  webRes.headers.forEach((val, key) => {
    outHeaders[key] = val;
  });
  if (!outHeaders['referrer-policy']) {
    outHeaders['Referrer-Policy'] = 'strict-origin-when-cross-origin';
  }

  const arrBuf = await webRes.arrayBuffer();
  res.writeHead(webRes.status, outHeaders);
  res.end(arrBuf.byteLength > 0 ? Buffer.from(arrBuf) : undefined);
}

function handleStaticRequest(req, res, rawPathname, decodedPathname) {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, {
      Allow: 'GET, HEAD',
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    });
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

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': String(stat.size),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': cacheControl
  });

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

const server = http.createServer(async (req, res) => {
  try {
    const rawUrl = req.url || '/';
    const parsedUrl = new URL(rawUrl, `http://127.0.0.1:${PORT}`);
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
          version: '3.2.0',
          gateway: '3-echelon',
          render: Boolean(process.env.RENDER)
        },
        method === 'GET'
      );
      return;
    }

    if (decodedPathname === '/app' && (method === 'GET' || method === 'HEAD')) {
      const qs = parsedUrl.search || '';
      res.writeHead(301, {
        Location: `/app/${qs}`,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Cache-Control': 'no-cache'
      });
      res.end();
      return;
    }

    if (decodedPathname === '/api/tutor') {
      await handleApiTutor(req, res);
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

server.listen(PORT, HOST, () => {
  console.log(`[strictai] Server listening on http://${HOST}:${PORT}`);
});

function shutdown(signal) {
  console.log(`[strictai] Received ${signal}, shutting down...`);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
