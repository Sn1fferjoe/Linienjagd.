// Linienjagd Live: Website + Echtzeit-Proxy. Secret in Cloudflare: WPG_KEY
const PAGE = String.raw`<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Linienjagd Live</title>
<link rel="icon" href="/logo.svg"><link rel="stylesheet" href="/font.css">
<style>
:root{color-scheme:dark;--ink:#fff;--g:#ffd400;--soft:#1d1f22;--edge:#414347}
*{box-sizing:border-box}body{margin:0;font:500 1rem/1.5 Manrope,system-ui,sans-serif;color:white;background:#0b0c0e;font-variant-numeric:tabular-nums}
h1,h2,.big{font-weight:800;line-height:1.15;margin:0;letter-spacing:-.03em}
h1,.big{font-size:2rem}h2,nav b{font-size:1.25rem}h2{margin-bottom:18px}
.wrap{max-width:1150px;margin:auto;padding:0 22px}section{padding:36px 0}
nav{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;border-bottom:1px solid var(--edge);padding:14px 0}
nav span,nav b{display:flex;gap:14px;align-items:center;flex-wrap:wrap}nav a{display:flex;align-items:center;min-height:44px;color:inherit;text-decoration:none;font-weight:700}
nav a:first-child{color:var(--g)}
.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);gap:36px;align-items:start}
button,input{font:inherit;font-weight:650;min-width:0;min-height:46px;border-radius:11px;border:1px solid var(--edge);background:var(--soft);color:#fff;padding:10px 14px;touch-action:manipulation;overflow-wrap:anywhere}
input{width:100%}button{cursor:pointer}.dark,.lines button[aria-pressed=true]{background:var(--g);border-color:var(--g);color:black}
:focus-visible{outline:3px solid white;outline-offset:2px}
.row{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0}
.phone{border-radius:22px;background:#151719;padding:20px;box-shadow:inset 0 0 0 1px #ffffff20}
.dep{display:grid;grid-template-columns:60px 1fr auto;gap:10px;align-items:center;width:100%;text-align:left;border:0;background:transparent;border-top:1px solid var(--edge);border-radius:0;padding:12px 0}
.dep small{display:block;font:inherit;color:#bdc0c5}.tag{border-radius:8px;text-align:center;padding:5px 2px;background:var(--soft);border:1px solid var(--edge)}
.bar{height:9px;border-radius:9px;background:#34363a;overflow:hidden}.bar i{display:block;height:100%;width:0;background:var(--g)}
.lines{display:grid;grid-template-columns:repeat(auto-fill,minmax(75px,1fr));gap:8px}
.band{background:var(--soft)}.three{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
details{border-bottom:1px solid var(--edge);padding:14px 0}summary{cursor:pointer;font-weight:650}
@media(max-width:820px){.cols,.three{grid-template-columns:minmax(0,1fr)}.wrap{padding:0 14px}.phone{padding:14px}.dep{gap:6px}}
</style></head><body>
<header class="hero"><div class="wrap"><nav><b><img src="/logo.svg" alt="" width="36" height="36">Linienjagd</b><span><a href="/">Tagesplaner</a><a href="#linien">Linien</a><a href="#fragen">Fragen</a></span></nav>
<section class="cols"><div><h1>Alle Linien,<br>ein Tag.</h1>
<p>Fahr jede Buslinie in Winnipeg. Sieh live, was als Nächstes kommt und welche Linie dir noch fehlt.</p>
<form id="search" class="row"><input id="q" placeholder="Haltestelle suchen" aria-label="Haltestelle"><button class="dark">Suchen</button><button type="button" id="near">In meiner Nähe</button></form>
<div id="hits" class="row"></div>
<div class="big" id="count">0 / –</div><p>Linien gefahren</p><div class="bar"><i id="fill"></i></div></div>
<div class="phone"><b id="stopname">Haltestelle wird geladen</b><p id="status" role="status"></p><div id="deps"></div></div></section></div></header>
<main><section class="wrap" id="linien"><h2>Deine Linien</h2><p>Tippe eine Linie an, nachdem du mindestens eine Station gefahren bist.</p><div class="lines" id="lines"></div></section>
<section class="band"><div class="wrap three"><div><div class="big" id="open">–</div>Linien offen</div><div><div class="big" id="time">0:00</div>Stunden unterwegs</div><div><button id="reset">Fortschritt löschen</button></div></div></section>
<section class="wrap" id="fragen"><h2>Fragen</h2>
<details><summary>Wie aktuell sind die Zeiten?</summary>Die Abfahrtszeiten von Winnipeg Transit werden alle 30 Sekunden neu geladen.</details>
<details><summary>Was heißt „zu knapp“?</summary>Der Bus fährt in weniger als 3 Minuten.</details>
<details><summary>Wo wird mein Fortschritt gespeichert?</summary>Nur in diesem Browser auf deinem Gerät.</details>
<p>Daten: Winnipeg Transit Open Data. Kein offizielles Angebot von Winnipeg Transit.</p></section></main>
<script>
const $=id=>document.getElementById(id);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
let s={done:[],start:0,stop:null},routes=[],deps=[];
try{Object.assign(s,JSON.parse(localStorage.getItem('lj')))}catch(e){}
const save=()=>{try{localStorage.setItem('lj',JSON.stringify(s))}catch(e){}};
async function api(p){const r=await fetch('/api/'+p);const j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||'Fehler '+r.status);return j}
const has=n=>s.done.includes(String(n));
function toggle(n){n=String(n);s.done=has(n)?s.done.filter(x=>x!==n):s.done.concat(n);if(!s.start)s.start=Date.now();save();draw()}
function draw(){
 const n=routes.filter(r=>has(r.number)).length,t=routes.length;
 $('count').textContent=n+' / '+(t||'–');$('open').textContent=t?t-n:'–';$('fill').style.width=(t?n/t*100:0)+'%';
 $('lines').innerHTML=routes.map(r=>'<button data-n="'+esc(r.number)+'" aria-pressed="'+has(r.number)+'" title="'+esc(r.name)+'">'+esc(r.number)+'</button>').join('');
 const now=new Date(new Date().toLocaleString('en-US',{timeZone:'America/Winnipeg'}));
 $('deps').innerHTML=deps.map(d=>({d,m:Math.floor((new Date(d.t)-now)/60000)})).filter(x=>x.m>=0).slice(0,8).map(({d,m})=>
  '<button class="dep" data-n="'+esc(d.n)+'"><span class="tag">'+esc(d.n)+'</span><span>'+esc(d.to)+'<small>'+(d.x?'Fällt aus':(has(d.n)?'Schon gefahren':'Neue Linie')+(d.late>0?', +'+d.late+' min':''))+'</small></span><b>'+(m<3?'zu knapp':m+' min')+'</b></button>').join('');
}
let generation=0;
async function load(){
 const gen=++generation;
 if(!s.stop)return;$('stopname').textContent=s.stop.name;
 try{const j=await api('dep?stop='+s.stop.key);if(gen!==generation)return;
  deps=(j.stopSchedule.routeSchedules||[]).flatMap(rs=>(rs.scheduledStops||[]).map(x=>{const a=x.times.departure||x.times.arrival,t=a.estimated||a.scheduled;
   return{n:rs.route.number||rs.route.key,to:(x.variant&&x.variant.name)||rs.route.name,t,late:Math.round((new Date(t)-new Date(a.scheduled))/60000),x:String(x.cancelled)==='true'}})).sort((a,b)=>a.t.localeCompare(b.t));
  $('status').textContent=deps.length?'Stand '+new Date().toLocaleTimeString('de-DE'):'Keine Abfahrten in den nächsten 2 Stunden.';
 }catch(e){$('status').textContent=e.message+'. Neuer Versuch in 30 Sekunden.'}
 draw()
}
function pick(list){$('hits').innerHTML=list.length?'':'Nichts gefunden.';list.slice(0,6).forEach(x=>{const b=document.createElement('button');b.textContent=x.name;b.onclick=()=>{s.stop={key:x.key,name:x.name};deps=[];save();$('hits').innerHTML='';load()};$('hits').append(b)})}
const fail=e=>$('hits').textContent=e.message;
$('search').onsubmit=e=>{e.preventDefault();const q=$('q').value.trim();if(q)api('find?q='+encodeURIComponent(q)).then(j=>pick(j.stops||[])).catch(fail)};
$('near').onclick=()=>navigator.geolocation.getCurrentPosition(p=>api('near?lat='+p.coords.latitude+'&lon='+p.coords.longitude).then(j=>pick(j.stops||[])).catch(fail),()=>fail(Error('Standort nicht freigegeben. Such die Haltestelle über den Namen.')));
document.onclick=e=>{const b=e.target.closest('[data-n]');if(b)toggle(b.dataset.n)};
$('reset').onclick=()=>{if(confirm('Fortschritt wirklich löschen?')){s.done=[];s.start=0;save();draw()}};
setInterval(()=>{const m=s.start?Math.floor((Date.now()-s.start)/60000):0;$('time').textContent=Math.floor(m/60)+':'+String(m%60).padStart(2,'0')},1000);
setInterval(load,30000);
api('routes').then(j=>{routes=j.routes.filter(r=>{const n=Number(r.number);return !(n>=101&&n<=112)});draw()}).catch(fail);
if(s.stop)load();else api('find?q=unicity').then(j=>{s.stop=j.stops&&j.stops[0];if(s.stop)load();else $('stopname').textContent='Such deine Haltestelle'}).catch(e=>{$('stopname').textContent='Keine Live-Daten';$('status').textContent=e.message});
</script></body></html>`;

const PLANNER_ROOT = 'https://raw.githubusercontent.com/Sn1fferjoe/Linienjagd./06a8a0c7716d9630f51be4062badf7061fa883e5/';
const PLANNER_ASSETS = new Set(['index.html','app.css','app.js','linienjagd-worker.js','linienjagd-realtime.js','city-search.js','bus-loader.js','bus-scene.js','config.js','feeds.json','leaflet.css','leaflet.js','jszip.min.js','three.module.min.js','logo.svg','fx.css','fx.js']);
const PLANNER_EXTERNAL = {'images/layers.png':'https://raw.githubusercontent.com/Leaflet/Leaflet/v1.9.4/dist/images/layers.png','images/layers-2x.png':'https://raw.githubusercontent.com/Leaflet/Leaflet/v1.9.4/dist/images/layers-2x.png','images/marker-icon.png':'https://raw.githubusercontent.com/Leaflet/Leaflet/v1.9.4/dist/images/marker-icon.png','images/marker-icon-2x.png':'https://raw.githubusercontent.com/Leaflet/Leaflet/v1.9.4/dist/images/marker-icon-2x.png','images/marker-shadow.png':'https://raw.githubusercontent.com/Leaflet/Leaflet/v1.9.4/dist/images/marker-shadow.png'};
const PLANNER_TYPES = {html:'text/html; charset=utf-8',js:'application/javascript; charset=utf-8',css:'text/css; charset=utf-8',json:'application/json; charset=utf-8',svg:'image/svg+xml',png:'image/png'};
function patchPlannerApp(source) {
  const oldLoad = "networkData = m; currentResult = null; excluded.clear(); $('go').disabled = false; $('stop').disabled = true;";
  const newLoad = "networkData = m; currentResult = null; excluded.clear();\n      if (activeFeedId === 'winnipeg-static') {\n        for (const line of m.lines || []) {\n          if (/^(?:10[1-9]|11[0-2])(?:$|[^0-9])/.test(String(line.label || '').trim())) excluded.add(line.key);\n        }\n      }\n      $('go').disabled = false; $('stop').disabled = true;";
  const oldShown = "const shown = networkData.lines.filter(line => getModes().includes(line.mode) && (line.label + ' ' + line.agency).toLocaleLowerCase().includes(filter));";
  const newShown = "const isWinnipeg = activeFeedId === 'winnipeg-static';\n    const isDemandRoute = line => isWinnipeg && /^(?:10[1-9]|11[0-2])(?:$|[^0-9])/.test(String(line.label || '').trim());\n    const demandKeys = new Set(networkData.lines.filter(isDemandRoute).map(line => line.key));\n    const fixedLines = networkData.lines.filter(line => !isDemandRoute(line));\n    const fixedExcluded = [...excluded].filter(key => !demandKeys.has(key)).length;\n    const shown = fixedLines.filter(line => getModes().includes(line.mode) && (line.label + ' ' + line.agency).toLocaleLowerCase().includes(filter));";
  const oldNote = 'von ${networkData.lines.length} Linien · ${excluded.size} ausgeschlossen';
  const newNote = 'von ${fixedLines.length} regulären Linien · ${fixedExcluded} ausgeschlossen';
  const oldTag = "$('lineCountTag').textContent = networkData.lines.length + ' Linien';";
  const newTag = "$('lineCountTag').textContent = fixedLines.length + ' reguläre Linien';";
  if (!source.includes(oldLoad) || !source.includes(oldShown) || !source.includes(oldNote) || !source.includes(oldTag)) {
    throw new Error('Planner-Code entspricht nicht dem erwarteten Stand; Winnipeg-Filter wurde nicht angewendet.');
  }
  return source.replace(oldLoad,newLoad).replace(oldShown,newShown).replace(oldNote,newNote).replace(oldTag,newTag);
}
async function servePlanner(path) {
  const file = !path || path.endsWith('/') ? 'index.html' : path;
  if (!PLANNER_ASSETS.has(file) && !Object.prototype.hasOwnProperty.call(PLANNER_EXTERNAL,file)) return new Response('Nicht gefunden', {status:404});
  const upstream = await fetch(PLANNER_EXTERNAL[file] || PLANNER_ROOT + file, {cf:{cacheEverything:true,cacheTtl:300}});
  if (!upstream.ok) return new Response('Planner-Datei konnte nicht geladen werden (' + upstream.status + ').', {status:upstream.status});
  let body = (file === 'index.html' || file === 'app.js') ? await upstream.text() : upstream.body;
  if (file === 'app.js') body = patchPlannerApp(body);
  if (file === 'index.html') {
    body = body.replace("connect-src 'self' https://linienjagd-feed-proxy.timfreund1003.workers.dev", "connect-src 'self' https://photon.komoot.io https://linienjagd-feed-proxy.timfreund1003.workers.dev");
    body = body.replace('CITY TRANSIT / ROUTE COVERAGE</span>', 'CITY TRANSIT / ROUTE COVERAGE</span><a href="/live">LIVE-TRACKER ↗</a>');
  }
  const ext = file.split('.').pop().toLowerCase();
  return new Response(body, {headers:{'content-type':PLANNER_TYPES[ext] || 'application/octet-stream','cache-control':'public, max-age=300','x-content-type-options':'nosniff'}});
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url), p = url.searchParams;
    if (request.method !== 'GET') return json({ error: 'Nicht erlaubt' }, 405);
    if (url.pathname === '/classic') return Response.redirect(new URL('/classic/', url), 308);
    if (url.pathname.startsWith('/classic/')) return servePlanner(url.pathname.slice('/classic/'.length));
    if (!url.pathname.startsWith('/api/')) return new Response(PAGE, { headers: {
      'content-type': 'text/html;charset=utf-8',
      'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'
    } });
    if (!env.WPG_KEY) return json({ error: 'Der API-Schlüssel WPG_KEY fehlt' }, 500);

    // Nur diese vier Abfragen sind möglich, der Schlüssel bleibt auf dem Server
    const kind = url.pathname.slice(5), stop = p.get('stop') || '', q = (p.get('q') || '').slice(0, 40);
    const lat = Number(p.get('lat')), lon = Number(p.get('lon'));
    let path, ttl = 3600, extra = '';
    if (kind === 'routes') path = 'routes.json';
    else if (kind === 'find' && q) path = 'stops:' + encodeURIComponent(q) + '.json';
    else if (kind === 'near' && lat && lon && Math.abs(lat)<=90 && Math.abs(lon)<=180) { path = 'stops.json'; extra = '&lat=' + lat.toFixed(4) + '&lon=' + lon.toFixed(4) + '&distance=500'; }
    else if (kind === 'dep' && /^\d{1,6}$/.test(stop)) { path = 'stops/' + stop + '/schedule.json'; extra = '&max-results-per-route=3'; ttl = 20; }
    else return json({ error: 'Ungültige Anfrage' }, 400);
    // Zwischenspeichern, damit viele Besucher das Limit (100/Minute) nicht sofort erreichen
    const res = await fetch('https://api.winnipegtransit.com/v4/' + path + '?json-camel-case=true' + extra + '&api-key=' + env.WPG_KEY,
      { cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': ttl, '400-599': 0 } } });
    if (!res.ok) return json({ error: 'Winnipeg Transit antwortet mit Fehler ' + res.status }, 502);
    return new Response(res.body, { headers: { 'content-type': 'application/json' } });
  }
};
