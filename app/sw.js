/* StrictAI App Offline Service Worker */
'use strict';

var CACHE_NAME = 'strictai-app-v3.7.0';
var CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/apple-touch-icon.png',
  './css/tokens.css',
  './css/mobile-app.css',
  './css/theme-studio.css',
  './js/react-runtime.js',
  './js/icons.js',
  './js/strictpass-3d.js',
  './js/firebase-config.js',
  './js/firebase-auth-core.js',
  './js/app-telemetry.js',
  './js/app-curriculum.js',
  './js/app-anticheat.js',
  './js/app-state.js',
  './js/app-views-study.js',
  './js/app-views-control.js',
  './js/theme-studio.js',
  './js/app-main.js'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_ASSETS).catch(function () {
        return Promise.resolve();
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (k) {
            return k !== CACHE_NAME;
          })
          .map(function (k) {
            return caches.delete(k);
          })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isWebpRequest(urlObj) {
  return /\.webp(\?.*)?$/i.test(urlObj.pathname);
}

function isNetworkFirstAsset(urlObj, req) {
  if (req.mode === 'navigate') return true;
  if (urlObj.pathname.endsWith('/')) return true;
  return /\.(html|js|css|webmanifest)(\?.*)?$/i.test(urlObj.pathname);
}

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;

  var urlStr = event.request.url;
  if (urlStr.indexOf('http') !== 0) return;

  var urlObj;
  try {
    urlObj = new URL(urlStr);
  } catch (_err) {
    return;
  }

  /* Never intercept /api/ requests or external auth/AI APIs */
  if (urlObj.pathname.indexOf('/api/') !== -1) return;
  if (urlObj.origin !== self.location.origin) return;

  /* Cache-First for .webp StrictPass card artwork */
  if (isWebpRequest(urlObj)) {
    event.respondWith(
      caches.match(event.request).then(function (cached) {
        if (cached) return cached;
        return fetch(event.request).then(function (resp) {
          if (resp && resp.status === 200) {
            var copy = resp.clone();
            caches.open(CACHE_NAME).then(function (cache) {
              cache.put(event.request, copy);
            });
          }
          return resp;
        });
      })
    );
    return;
  }

  /* Network-First for .html, .js, .css so updates propagate immediately */
  if (isNetworkFirstAsset(urlObj, event.request)) {
    event.respondWith(
      fetch(event.request)
        .then(function (resp) {
          if (resp && resp.status === 200 && resp.type === 'basic') {
            var copy = resp.clone();
            caches.open(CACHE_NAME).then(function (cache) {
              cache.put(event.request, copy);
            });
          }
          return resp;
        })
        .catch(function () {
          return caches.match(event.request).then(function (cached) {
            if (cached) return cached;
            if (event.request.mode === 'navigate') {
              return caches.match('./index.html');
            }
            return new Response('Offline', { status: 503 });
          });
        })
    );
    return;
  }
});
