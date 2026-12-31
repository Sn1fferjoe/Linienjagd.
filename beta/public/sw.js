const CACHE='linienjagd-5-assist510-01'
const files=['/ultra.mjs','/dialogue.mjs','/voice.mjs','/preferences.mjs','/cities.mjs','/berlin.b64','/','/start.mjs','/atlas.json','/atlas.mjs','/motion.mjs','/guidance.mjs','/flow.css','/places.json','/places.mjs','/walking.mjs','/location.mjs','/smart.css','/walk-0.bin','/walk-1.bin','/analytics.mjs','/dashboard.css','/journey.mjs','/connections.mjs','/street.mjs','/app.mjs','/planner.mjs','/map.mjs','/icons.mjs','/storage.mjs','/ui.css','/font.css','/leaflet.js','/leaflet.css','/jszip.min.js','/optimize.mjs','/intent.mjs','/assistant.mjs','/assist.css','/info','/example.json','/v3/gtfs.mjs','/v3/search.mjs','/v4/core/request.mjs','/v4/engine/frontier.mjs','/v4/engine/index.mjs','/v4/engine/repair.mjs','/v4/engine/replay.mjs','/v4/engine/scan.mjs','/v4/engine/transfers.mjs','/v4/worker/shapes.mjs','/gtfs-00.bin','/gtfs-01.bin','/gtfs-02.bin']
// Fetch each JS module through its versioned entry. A previous client can
// keep its existing app open while this complete offline set is installed.
const key=path=>path
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(async c=>{
  await c.addAll(files.map(path=>new Request(key(path),{cache:'reload'})))
  await self.skipWaiting()
})))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const k of await caches.keys())if(k.startsWith('linienjagd-5-')&&k!==CACHE)await caches.delete(k)
  await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
  const u=new URL(event.request.url)
  if(event.request.method!=='GET'||u.origin!==location.origin)return
  const path=['/smart','/smart/','/smart/4.2','/flow/4.3','/flow/4.3.1','/flow/4.3.2','/flow/winnipeg'].includes(u.pathname)?'/':u.pathname.replace(/^\/(?:v42(?:r4)?|v43[bcd]?)\//,'/')
  if(!files.includes(path))return
  event.respondWith(caches.open(CACHE).then(async c=>(await c.match(key(path)))||fetch(event.request)))
})
