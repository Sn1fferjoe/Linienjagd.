const CACHE='linienjagd-5-wpg41-01'
const files=['/','/analytics.mjs','/dashboard.css','/journey.mjs','/connections.mjs','/street.mjs','/app.mjs','/planner.mjs','/map.mjs','/icons.mjs','/storage.mjs','/ui.css','/font.css','/leaflet.js','/leaflet.css','/jszip.min.js','/optimize.mjs','/network.json','/example.json','/v3/gtfs.mjs','/v3/search.mjs','/v4/core/request.mjs','/v4/engine/frontier.mjs','/v4/engine/index.mjs','/v4/engine/repair.mjs','/v4/engine/replay.mjs','/v4/engine/scan.mjs','/v4/engine/transfers.mjs','/v4/worker/shapes.mjs','/gtfs-00.bin','/gtfs-01.bin','/gtfs-02.bin']
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(c=>c.addAll(files))))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const k of await caches.keys())if(k.startsWith('linienjagd-5-')&&k!==CACHE)await caches.delete(k)
  await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
  const u=new URL(event.request.url)
  if(event.request.method!=='GET'||u.origin!==location.origin||!files.includes(u.pathname))return
  event.respondWith(caches.open(CACHE).then(async c=>(await c.match(u.pathname))||fetch(event.request)))
})
