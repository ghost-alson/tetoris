/* Tetoris service worker — offline play. The shell (page, manifest,
   icons) is cached on install so the game opens with no connection;
   boss tracks join the cache the first time each one plays, so a
   fight's music works offline after that. The shared hi-score
   stores and Google Fonts stay network-only — the game already
   keeps its own on-device copy of the shared data, and the fonts
   fall back to system fonts offline. The cache name carries the
   app version, so a new release replaces the shell on the next
   visit instead of serving a stale one. */
var CACHE = "tetoris-1.13.1";
var SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "assets/icon-192.png",
  "assets/icon-512.png",
  "assets/icon-maskable.png",
  "assets/apple-touch-icon.png"
];
self.addEventListener("install", function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ return c.addAll(SHELL); }).then(function(){ return self.skipWaiting(); }));
});
self.addEventListener("activate", function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){ return k !== CACHE; }).map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});
self.addEventListener("fetch", function(e){
  if (e.request.method !== "GET") return;
  var url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; /* stores + fonts stay network-only */
  e.respondWith(caches.match(e.request).then(function(hit){
    var net = fetch(e.request).then(function(res){
      if (res && res.ok){
        var copy = res.clone();
        caches.open(CACHE).then(function(c){ c.put(e.request, copy); });
      }
      return res;
    }).catch(function(){ return hit; });
    return hit || net;
  }));
});
