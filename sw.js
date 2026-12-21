/* Tetoris service worker — offline play. The shell (page, manifest,
   icons) is cached on install so the game opens with no connection;
   boss tracks join the cache the first time each one plays, so a
   fight's music works offline after that. The shared hi-score
   stores and Google Fonts stay network-only — the game already
   keeps its own on-device copy of the shared data, and the fonts
   fall back to system fonts offline. The cache name carries the
   app version, so a new release replaces the shell on the next
   visit instead of serving a stale one.

   Navigations are network-first (fresh shell whenever online, no
   stale lock after a deploy) with the cached shell as the offline
   fallback. Teto raid media (Dec trailer + Jan 2027 song/sprites)
   is NEVER precached: each file joins its own versioned raid
   cache only on first use (trailer tap / raid panel open), and
   that cache is evicted after 7 Feb 2027 SGT so ~7.8MB of raid
   media does not sit on phones forever. Range requests (MP4/M4A
   seeking) are never cached as 206s: a cached full file is sliced
   into a proper 206, otherwise the Range goes straight to the
   network untouched. */
var CACHE = "tetoris-1.8.0";
var RAID_CACHE = "tetoris-raid-2027-01-v1";
var RAID_EVICT_MS = Date.UTC(2027, 1, 7, 16, 0, 0); /* 8 Feb 2027 00:00 SGT */
var RAID_ASSETS = /\/assets\/raid\/(tetoris-96k\.m4a|raid-trailer\.mp4|raid-trailer-poster\.jpg|teto-boss-sprite\.png|teto-boss-front\.png)$/;
var STRANGE_CACHE = "tetoris-strange-2027-03-v1";
var STRANGE_EVICT_MS = Date.UTC(2027, 3, 7, 16, 0, 0); /* 8 Apr 2027 00:00 SGT */
var STRANGE_ASSETS = /\/assets\/raid\/(strange-trailer\.mp4|strange-trailer-poster\.jpg|r2-theme-96k\.m4a|strange-banner\.png)$/;
/* March raid reward background (light/dark, neutral filenames):
   NEVER precached and never fetched before the bundle is granted
   and worn — but permanent once earned, so its lazy cache is
   never evicted (unlike the trailer/raid media above). */
var REWARD_CACHE = "tetoris-rewards-v1";
var REWARD_ASSETS = /\/assets\/raid\/(r2-bg-light\.jpg|r2-bg-dark\.jpg)$/;
function strangeExpired(){ return Date.now() >= STRANGE_EVICT_MS; }
var SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "assets/icon-192.png",
  "assets/icon-512.png",
  "assets/icon-maskable.png",
  "assets/apple-touch-icon.png"
];
function raidExpired(){ return Date.now() >= RAID_EVICT_MS; }
self.addEventListener("install", function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ return c.addAll(SHELL); }).then(function(){ return self.skipWaiting(); }));
});
self.addEventListener("activate", function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){
      if (k === CACHE) return false;
      if (k === RAID_CACHE && !raidExpired()) return false; /* raid media survives app updates through Jan */
      if (k === STRANGE_CACHE && !strangeExpired()) return false;
      if (k === REWARD_CACHE) return false; /* earned reward art is permanent */
      return true;
    }).map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});
/* Slice a cached full response into a 206 for a Range request.
   Returns null when the range is unusable (caller falls through
   to the network / full response). */
function rangeResponse(full, rangeHeader){
  var m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader || "");
  if (!m || (m[1] === "" && m[2] === "")) return null;
  return full.clone().arrayBuffer().then(function(buf){
    var size = buf.byteLength, start, end;
    if (m[1] === ""){ /* suffix range: last N bytes */
      var n = parseInt(m[2], 10);
      if (!n) return null;
      start = Math.max(0, size - n); end = size - 1;
    } else {
      start = parseInt(m[1], 10);
      end = m[2] === "" ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
    }
    if (start > end || start >= size){
      return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
    }
    var headers = new Headers(full.headers);
    headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
    headers.set("Content-Length", String(end - start + 1));
    headers.set("Accept-Ranges", "bytes");
    return new Response(buf.slice(start, end + 1), { status: 206, headers: headers });
  });
}
function cacheFull(cacheName, request, res){
  if (res && res.status === 200){
    var copy = res.clone();
    caches.open(cacheName).then(function(c){ c.put(request, copy); });
  }
}
self.addEventListener("fetch", function(e){
  if (e.request.method !== "GET") return;
  var url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; /* stores + fonts stay network-only */
  var isReward = REWARD_ASSETS.test(url.pathname);
  var isStrange = STRANGE_ASSETS.test(url.pathname);
  var isRaid = RAID_ASSETS.test(url.pathname) || isStrange || isReward;
  var raidCacheName = isReward ? REWARD_CACHE : isStrange ? STRANGE_CACHE : RAID_CACHE;
  if ((isStrange && strangeExpired()) || (!isStrange && !isReward && isRaid && raidExpired())){
    e.waitUntil(caches.delete(raidCacheName));
    return;
  }
  var range = e.request.headers.get("Range");
  if (e.request.mode === "navigate"){
    e.respondWith(fetch(e.request).then(function(res){
      cacheFull(CACHE, "index.html", res);
      return res;
    }).catch(function(){
      return caches.match("index.html").then(function(hit){
        return hit || caches.match("./");
      });
    }));
    return;
  }
  if (isRaid){
    /* lazy cache-first: nothing here is fetched until the game
       first asks for it (trailer tap / raid panel). */
    e.respondWith(caches.open(raidCacheName).then(function(c){
      return c.match(e.request, { ignoreSearch: true }).then(function(hit){
        if (hit) return range ? rangeResponse(hit, range).then(function(r){ return r || hit; }) : hit;
        if (range) return fetch(e.request); /* stream/seek from network; never store a 206 */
        return fetch(e.request).then(function(res){
          cacheFull(raidCacheName, e.request, res);
          return res;
        });
      });
    }));
    return;
  }
  if (range){
    /* boss tracks etc.: slice from cache when we have the full
       file, else pass the Range through untouched. */
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(function(hit){
      if (!hit) return fetch(e.request);
      return rangeResponse(hit, range).then(function(r){ return r || fetch(e.request); });
    }));
    return;
  }
  e.respondWith(caches.match(e.request).then(function(hit){
    var net = fetch(e.request).then(function(res){
      cacheFull(CACHE, e.request, res);
      return res;
    }).catch(function(){ return hit; });
    return hit || net;
  }));
});
