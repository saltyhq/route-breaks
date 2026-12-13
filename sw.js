/* Bump CACHE when any cached file changes so installed phones pick up the new copy. */
var CACHE = 'route-breaks-v20';

var ASSETS = [
  './index.html',
  './styles.css',
  './app.js',
  './break-plan.js',
  './geo.js',
  './extras.js',
  './stats.js',
  './route-log.js',
  './route-map.js',
  './book.js',
  './manifest.webmanifest',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key !== CACHE;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isShellRequest(url, request) {
  var path = url.pathname;
  if (path.endsWith('/') || path.endsWith('/index.html')) return true;
  if (request.mode !== 'navigate') return false;
  var last = path.split('/').pop();
  return last.indexOf('.') === -1;
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  event.respondWith(cacheFirst(request, url));
});

function cacheFirst(request, url) {
  var indexUrl = new URL('./index.html', self.location).href;
  var shell = isShellRequest(url, request);
  return caches.open(CACHE).then(function (cache) {
    return cache.match(request, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      if (shell) {
        return cache.match(indexUrl, { ignoreSearch: true }).then(function (indexHit) {
          if (indexHit) return indexHit;
          return fromNetwork(cache, request, shell, indexUrl);
        });
      }
      return fromNetwork(cache, request, shell, indexUrl);
    });
  });
}

function fromNetwork(cache, request, shell, indexUrl) {
  return fetch(request).then(function (response) {
    if (response && response.ok && response.type === 'basic') {
      cache.put(request, response.clone());
    }
    return response;
  }).catch(function () {
    if (!shell) return Response.error();
    return cache.match(indexUrl, { ignoreSearch: true }).then(function (indexCached) {
      if (indexCached) return indexCached;
      return new Response('Offline', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    });
  });
}
