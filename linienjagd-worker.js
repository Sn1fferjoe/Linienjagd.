/* Linienjagd 2.0 – GTFS import + time-dependent connection search worker. */
try{importScripts('./jszip.min.js');}catch{importScripts('./linienjagd-vendor/jszip.min.js');}

let archive = null;
let network = null;
let cancelled = false;

// Cache bereits aufgebauter Betriebstage. Die Speichergrenze ist eine Schätzung,
// weil JavaScript die tatsächliche Heap-Größe einzelner Objekte nicht offenlegt.
const networkCache = new Map();
let networkCacheBytes = 0;
const NETWORK_CACHE_MAX_BYTES = 32 * 1024 * 1024;

function estimateNetworkCacheBytes(net) {
  let shapeBytes = 0;
  if (net.shapes) for (const points of net.shapes.values()) shapeBytes += points.length * 40;
  return (net.connections?.length || 0) * 320
    + (net.stops?.length || 0) * 160
    + (net.lines?.length || 0) * 512
    + (net.transferRows?.length || 0) * 96
    + (net.pathwayRows?.length || 0) * 64 + shapeBytes;
}

function clearNetworkCache() {
  networkCache.clear();
  networkCacheBytes = 0;
}

const send = (type, data = {}) => self.postMessage({ type, ...data });
const asInt = (v, fallback = 0) => v === '' || v == null || !Number.isFinite(Number(v)) ? fallback : Number(v);
const gtfsTime = value => {
  if (!value) return null;
  const m = /^(\d{1,3}):(\d{2}):(\d{2})$/.exec(value.trim());
  return m ? (+m[1] * 3600 + +m[2] * 60 + +m[3]) : null;
};
const ymd = d => d.replaceAll('-', '');
const weekday = d => ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][new Date(d + 'T12:00:00').getDay()];
const distanceMeters = (a, b) => {
  if (!Number.isFinite(a.lat) || !Number.isFinite(a.lon) || !Number.isFinite(b.lat) || !Number.isFinite(b.lon)) return Infinity;
  const lat = (a.lat + b.lat) * Math.PI / 360;
  return Math.hypot((a.lat - b.lat) * 111195, (a.lon - b.lon) * Math.cos(lat) * 111195);
};

function findFile(zip, name, required = false) {
  const re = new RegExp('(^|/)' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.txt$', 'i');
  const found = zip.file(re);
  if (!found.length && required) throw new Error(name + '.txt fehlt im GTFS-Archiv.');
  return found[0] || null;
}

// Streaming RFC-4180 parser: quoted commas/newlines and escaped quotes are supported.
let bytesDone=0, bytesTotal=1, lastPost=0;
function splitQuoted(l){const r=[];let f='',q=false;for(let i=0;i<l.length;i++){const c=l[i];if(q){if(c!=='"')f+=c;else if(l[i+1]==='"'){f+='"';i++}else q=false}else if(c==='"')q=true;else if(c===','){r.push(f);f=''}else f+=c}r.push(f);return r}
// Schneller CSV-Leser: entpackt mit dem Browser-eigenen Entpacker und überspringt inaktive Fahrten früh.
async function eachCsv(zip, name, onRow, required = false, filter = null) {
  const file = findFile(zip, name, required);
  if (!file) return;
  let headers=null, col=-1, pending='', rest='';
  const emit=line=>{
    if(pending){line=pending+'\n'+line;pending='';}
    if(line.charCodeAt(line.length-1)===13)line=line.slice(0,-1);
    if(!line)return;
    let row;
    if(line.indexOf('"')<0)row=line.split(',');
    else{ if((line.split('"').length&1)===0){pending=line;return;} row=splitQuoted(line); }
    if(!headers){headers=row.map((v,i)=>(i===0?v.replace(/^\uFEFF/,''):v).trim());if(filter)col=headers.indexOf(filter.col);return;}
    if(col>=0&&!filter.keep.has(row[col]))return;
    const obj={};for(let i=0;i<headers.length;i++)obj[headers[i]]=row[i]??'';onRow(obj);
  };
  const decoder=new TextDecoder('utf-8');
  const feed=chunk=>{
    const parts=(rest+decoder.decode(chunk,{stream:true})).split('\n');rest=parts.pop();for(const p of parts)emit(p);
    bytesDone+=chunk.length;
    if(performance.now()-lastPost>200){lastPost=performance.now();send('loadProgress',{pct:Math.min(99,100*bytesDone/bytesTotal)});}
  };
  const d=file._data;
  if(typeof DecompressionStream==='function'&&d?.compressedContent&&d.compression?.magic==='\x08\x00'){
    const rd=new Blob([d.compressedContent]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for(;;){const{value,done}=await rd.read();if(done)break;feed(value);}
  } else await new Promise((resolve,reject)=>{const st=file.internalStream('uint8array');st.on('data',feed).on('error',reject).on('end',resolve).resume();});
  rest+=decoder.decode(); if(rest)emit(rest);
}

function activeServices(day, calendars, exceptions) {
  const y = ymd(day), wd = weekday(day), active = new Set();
  for (const c of calendars) if (c[wd] === '1' && c.start_date <= y && y <= c.end_date) active.add(c.service_id);
  for (const x of exceptions) if (x.date === y) {
    if (x.exception_type === '1') active.add(x.service_id);
    else if (x.exception_type === '2') active.delete(x.service_id);
  }
  return active;
}

function typeLabel(type) {
  const t=Number(type);
  if (t===0 || (t>=900 && t<=906)) return 'Straßenbahn';
  if (t===1 || (t>=400 && t<=404)) return 'U-/Stadtbahn';
  if (t===2 || (t>=100 && t<=117)) return 'Zug';
  if (t===715) return 'Bedarfsbus (GTFS Flex)';
  if (t===3 || (t>=700 && t<=714) || t===716) return 'Bus';
  if (t===4 || t===1200) return 'Fähre';
  if (t===5) return 'Kabelstraßenbahn';
  if (t===6 || (t>=1300 && t<=1307)) return 'Seilbahn';
  if (t===7 || t===1400) return 'Standseilbahn';
  if (t===11 || t===800) return 'Oberleitungsbus';
  if (t===12 || t===405) return 'Einschienenbahn';
  if (t>=200 && t<=209) return 'Fern-/Reisebus';
  if (t===1000) return 'Wasserverkehr';
  if (t===1100) return 'Luftverkehr';
  if (t>=1500 && t<=1507) return 'Taxi-/Bedarfsverkehr';
  if (t===1700 || t===1702) return 'Sonstiger Verkehr';
  return 'Verkehrsmittel ' + t;
}
function modeOf(type){const t=Number(type);
  if(isBus(t))return 'bus'; if(t===0||t===5||(t>=900&&t<=906))return 'tram'; if(t===1||t===12||(t>=400&&t<=405))return 'metro';
  if(t===2||(t>=100&&t<=117)||(t>=300&&t<400))return 'train'; if(t===4||t===1000||t===1200)return 'ferry'; return 'other';}
function isBus(type) {
  const t=Number(type);
  return t===3 || t===11 || t===800 || (t>=700 && t<=714) || t===716;
}

// Folgetag anhängen, damit Touren über Mitternacht (bis 47:59) möglich sind.
let loadOptions={};
const pause=()=>new Promise(r=>{if(typeof MessageChannel!=='function')return setTimeout(r,0);const m=new MessageChannel();m.port1.onmessage=()=>{m.port1.close();r()};m.port2.postMessage(0)});
async function buildNetworkUncached(options) {
  const net=await buildDay(options);
  net.nextDay=!!options.nextDay; if(!options.nextDay)return net;
  const next=new Date(options.date+'T12:00:00Z'); next.setUTCDate(next.getUTCDate()+1);
  try{
    const n=await buildDay({...options,date:next.toISOString().slice(0,10)}), idx=new Map(net.lines.map(l=>[l.key,l.index]));
    for(const c of n.connections){ const i=idx.get(c.lineKey); if(i===undefined||c.arr+86400>48*3600)continue;
      net.connections.push({...c,trip:'+1:'+c.trip,lineIndex:i,dep:c.dep+86400,arr:c.arr+86400,baseDep:c.baseDep+86400,baseArr:c.baseArr+86400}); }
    net.connections.sort((a,b)=>a.dep-b.dep||a.arr-b.arr);
    net.meta.connections=net.connections.length;
  }catch(e){}
  return net;
}

// Bereits berechnete Netze für spätere Datumswechsel wiederverwenden.
// Die Map-Reihenfolge dient als LRU: zuletzt verwendete Einträge stehen am Ende.
async function buildNetwork(options) {
  const key = `${options.date || ''}|${options.nextDay ? '1' : '0'}`;
  const cached = networkCache.get(key);

  if (cached) {
    networkCache.delete(key);
    networkCache.set(key, cached);
    cached.network.meta.cacheHit = true;
    send('status', { message: 'Fahrplan aus dem Zwischenspeicher geladen.' });
    return cached.network;
  }

  const built = await buildNetworkUncached(options);
  built.meta.cacheHit = false;

  const bytes = estimateNetworkCacheBytes(built);
  if (bytes > 0 && bytes <= NETWORK_CACHE_MAX_BYTES) {
    while (networkCache.size && networkCacheBytes + bytes > NETWORK_CACHE_MAX_BYTES) {
      const oldestKey = networkCache.keys().next().value;
      const oldest = networkCache.get(oldestKey);
      networkCache.delete(oldestKey);
      networkCacheBytes = Math.max(0, networkCacheBytes - (oldest?.bytes || 0));
    }

    networkCache.set(key, { network: built, bytes });
    networkCacheBytes += bytes;
  }

  return built;
}

async function buildDay(options) {
  const started = performance.now();
  const day = options.date;
  if (!day) throw new Error('Bitte zuerst ein Datum auswählen.');
  const warnings = [];
  bytesDone=0; bytesTotal=['agency','feed_info','calendar','calendar_dates','stops','routes','trips','stop_times','frequencies','transfers','pathways','shapes'].reduce((n,f)=>n+(findFile(archive,f,false)?._data?.uncompressedSize||0),0)||1;
  let feedInfo = {}, timezone = 'unbekannt', agencies = new Map();
  await eachCsv(archive, 'agency', g => {
    const id = g.agency_id || '__default__';
    agencies.set(id, { id, name: g.agency_name || id, timezone: g.agency_timezone || 'Etc/UTC' });
    if (timezone === 'unbekannt' && g.agency_timezone) timezone = g.agency_timezone;
  });
  await eachCsv(archive, 'feed_info', g => { feedInfo = g; });
  const calendars = [], exceptions = [];
  await eachCsv(archive, 'calendar', g => calendars.push({
    service_id: g.service_id, start_date: g.start_date, end_date: g.end_date,
    monday:g.monday,tuesday:g.tuesday,wednesday:g.wednesday,thursday:g.thursday,
    friday:g.friday,saturday:g.saturday,sunday:g.sunday
  }));
  await eachCsv(archive, 'calendar_dates', g => exceptions.push({ service_id:g.service_id, date:g.date, exception_type:g.exception_type }));
  const agencyZones=[...new Set([...agencies.values()].map(a=>a.timezone).filter(Boolean))];
  const services = activeServices(day, calendars, exceptions);
  if (!calendars.length && !exceptions.length) throw new Error('calendar.txt und calendar_dates.txt fehlen oder sind leer. Der Betriebstag kann nicht bestimmt werden.');

  const stops = [], stopIndex = new Map();
  await eachCsv(archive, 'stops', g => {
    const id = g.stop_id;
    if (!id) return;
    stopIndex.set(id, stops.length);
    stops.push({ id, name:g.stop_name || id, lat:asInt(g.stop_lat, NaN), lon:asInt(g.stop_lon, NaN),
      parent:g.parent_station || '', locationType:asInt(g.location_type, 0), wheelchair:asInt(g.wheelchair_boarding, 0) });
  }, true);

  const routeTable = new Map();
  await eachCsv(archive, 'routes', g => {
    if (!g.route_id) return;
    const agencyId = g.agency_id || '__default__';
    routeTable.set(g.route_id, {
      id:g.route_id, agencyId,
      agency:(agencies.get(agencyId)?.name || agencies.get('__default__')?.name || agencyId),
      short:g.route_short_name || '', long:g.route_long_name || '',
      type:asInt(g.route_type, 3), color:g.route_color || '',
      textColor:g.route_text_color || ''
    });
  }, true);
  const tripTable = new Map();
  await eachCsv(archive, 'trips', g => {
    const route = routeTable.get(g.route_id);
    if (!route || !services.has(g.service_id)) return;
    if (asInt(g.continuous_pickup, 0) !== 0 || asInt(g.continuous_drop_off, 0) !== 0) {
      warnings.push('Kontinuierliches Ein-/Aussteigen wird nicht als reguläre Haltestellenverbindung modelliert.');
    }
    tripTable.set(g.trip_id, { id:g.trip_id, route, serviceId:g.service_id, headsign:g.trip_headsign || '', direction:g.direction_id || '', events:[], shapeId:g.shape_id || '' });
  }, true);
  if (!tripTable.size) throw new Error('Für den ausgewählten Betriebstag wurden keine passenden Fahrten gefunden. Prüfe Datum und Verkehrsmittelauswahl.');

  await eachCsv(archive, 'stop_times', g => {
    const trip = tripTable.get(g.trip_id);
    if (!trip) return;
    const stop = stopIndex.get(g.stop_id);
    if (stop === undefined) return;
    const arr = gtfsTime(g.arrival_time), dep = gtfsTime(g.departure_time);
    trip.events.push({ stop, seq:asInt(g.stop_sequence, trip.events.length), arr, dep,
      pickup:asInt(g.pickup_type, 0), dropoff:asInt(g.drop_off_type, 0),
      shapeDist:asInt(g.shape_dist_traveled, Number.NaN), timepoint:asInt(g.timepoint, 1) });
  }, true, {col:'trip_id', keep:tripTable});

  const frequencies = new Map();
  await eachCsv(archive, 'frequencies', g => {
    if (!tripTable.has(g.trip_id)) return;
    const start = gtfsTime(g.start_time), end = gtfsTime(g.end_time), headway = asInt(g.headway_secs, 0);
    if (start != null && end != null && headway > 0) {
      if (!frequencies.has(g.trip_id)) frequencies.set(g.trip_id, []);
      frequencies.get(g.trip_id).push({ start, end, headway, exact:asInt(g.exact_times, 0) === 1 });
    }
  });

  const transferRows = [], pathwayRows = [];
  await eachCsv(archive, 'transfers', g => transferRows.push({
    from:g.from_stop_id, to:g.to_stop_id, type:asInt(g.transfer_type, 0),
    min:asInt(g.min_transfer_time, 0), fromTrip:g.from_trip_id || '', toTrip:g.to_trip_id || '',
    fromRoute:g.from_route_id || '', toRoute:g.to_route_id || ''
  }));
  await eachCsv(archive, 'pathways', g => pathwayRows.push({
    from:g.from_stop_id, to:g.to_stop_id, mode:asInt(g.pathway_mode, 1),
    length:asInt(g.length, 0), traversal:asInt(g.traversal_time, 0), bidirectional:asInt(g.is_bidirectional, 0) === 1,
    stairs:asInt(g.stair_count, 0)
  }));
  const shapes = new Map();
  let shapePoints = 0;
  const MAX_SHAPE_INPUT_POINTS = 750000;
  await eachCsv(archive, 'shapes', row => {
    if (shapePoints >= MAX_SHAPE_INPUT_POINTS) return;
    const id = row.shape_id, lat = asInt(row.shape_pt_lat, Number.NaN), lon = asInt(row.shape_pt_lon, Number.NaN);
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (!shapes.has(id)) shapes.set(id, []);
    shapes.get(id).push({ lat, lon, seq:asInt(row.shape_pt_sequence, 0), dist:asInt(row.shape_dist_traveled, Number.NaN) });
    shapePoints++;
  });
  for (const [id, points] of shapes) {
    points.sort((a,b)=>a.seq-b.seq);
    // Keep route geometry useful for display without letting huge shapes dominate memory.
    const maxPoints = 320;
    if (points.length > maxPoints) {
      const sampled = [];
      for (let i=0;i<maxPoints;i++) sampled.push(points[Math.round(i*(points.length-1)/(maxPoints-1))]);
      shapes.set(id, sampled);
    }
  }
  if (shapePoints >= MAX_SHAPE_INPUT_POINTS) warnings.push('Die Shapes-Datei ist sehr groß; die Geometrie wurde zur Speicherschonung begrenzt.');
  if (!shapePoints) warnings.push('Der GTFS-Datensatz enthält keine nutzbaren shape.txt-Geometrien; die Karte zeigt schematische Verbindungen.');
  if (agencyZones.length>1) warnings.push('Der GTFS-Datensatz enthält mehrere Agentur-Zeitzonen; Echtzeit-Zeitstempel werden derzeit anhand der ersten Agentur-Zeitzone interpretiert.');
  if (tripTable.size > 100000) warnings.push('Sehr viele Fahrten: Die Suche begrenzt die Zahl paralleler Zustände pro Haltestelle.');
  if (transferRows.some(x => x.type === 4 || x.type === 5 || x.fromTrip || x.toTrip || x.fromRoute || x.toRoute)) {
    warnings.push('Einige fahrten- oder liniengebundene GTFS-Transferregeln (z. B. In-seat-Transfers) können nur eingeschränkt abgebildet werden.');
  }

  const activeLines = new Map();
  for (const trip of tripTable.values()) {
    const key = trip.route.agencyId + '|' + trip.route.id;
    activeLines.set(key, trip.route);
  }
  const lineNameCounts = new Map();
  for (const r of activeLines.values()) {
    const nm = r.short || r.long || r.id;
    lineNameCounts.set(nm, (lineNameCounts.get(nm) || 0) + 1);
  }
  const lineMeta = [...activeLines].map(([key,r]) => {
    const name = r.short || r.long || r.id;
    return { key, name, label:lineNameCounts.get(name) > 1 ? name + ' · ' + r.agency : name,
      agency:r.agency, type:r.type, typeLabel:typeLabel(r.type), color:r.color, textColor:r.textColor };
  }).sort((a,b)=>a.label.localeCompare(b.label, 'de', {numeric:true}));
  const lineIndex = new Map(lineMeta.map((l,i)=>[l.key,i]));

  const connections = [];
  let approxRuns = 0, totalTripRuns = 0, tripOrdinal = 0;
  const selectedRoutes = new Set(activeLines.keys());
  for (const trip of tripTable.values()) {
    const key = trip.route.agencyId + '|' + trip.route.id;
    if (!selectedRoutes.has(key)) continue;
    const ev = trip.events;
    if (ev.length < 2) continue;
    ev.sort((a,b)=>a.seq-b.seq);
    // Fill incomplete arrival/departure pairs by interpolation between known timepoints.
    const known = ev.map((e,i)=>({i,t:e.dep ?? e.arr})).filter(x=>x.t != null);
    if (!known.length) continue;
    for (let i=0;i<ev.length;i++) {
      if (ev[i].arr == null && ev[i].dep != null) ev[i].arr = ev[i].dep;
      if (ev[i].dep == null && ev[i].arr != null) ev[i].dep = ev[i].arr;
    }
    for (let k=0;k<known.length-1;k++) {
      const a=known[k], b=known[k+1];
      for (let j=a.i+1;j<b.i;j++) {
        const t=Math.round(a.t+(b.t-a.t)*(j-a.i)/(b.i-a.i));
        if (ev[j].arr==null) ev[j].arr=t;
        if (ev[j].dep==null) ev[j].dep=t;
      }
    }
    const firstKnown=known[0], lastKnown=known.at(-1);
    for (let j=0;j<firstKnown.i;j++) { ev[j].arr ??= firstKnown.t; ev[j].dep ??= firstKnown.t; }
    for (let j=lastKnown.i+1;j<ev.length;j++) { ev[j].arr ??= lastKnown.t; ev[j].dep ??= lastKnown.t; }
    for (const e of ev) { e.arr ??= e.dep; e.dep ??= e.arr; }
    const freq = frequencies.get(trip.id);
    const shifts = [];
    if (freq?.length) {
      const base = ev[0].dep;
      for (const f of freq) {
        for (let t=f.start; t<f.end && shifts.length < 2500; t += f.headway) {
          shifts.push({ shift:t-base, approximate:!f.exact });
        }
      }
    } else shifts.push({ shift:0, approximate:false });
    for (const run of shifts) {
      const runId = trip.id + '#' + tripOrdinal++;
      totalTripRuns++;
      if (run.approximate) approxRuns++;
      for (let i=0;i<ev.length-1;i++) {
        const a=ev[i], b=ev[i+1];
        const dep=a.dep + run.shift, arr=b.arr + run.shift;
        if (arr < dep) continue;
        if (!Number.isFinite(dep) || !Number.isFinite(arr) || dep < 0 || arr > 72*3600) continue;
        connections.push({trip:runId,tripId:trip.id,routeId:trip.route.id,agencyId:trip.route.agencyId,routeType:trip.route.type,direction:trip.direction,
          lineKey:key,line:lineMeta[lineIndex.get(key)]?.label || trip.route.short || trip.route.id, agency:trip.route.agency, typeLabel:typeLabel(trip.route.type),
          from:a.stop, to:b.stop, dep, arr, baseDep:dep, baseArr:arr,
          pickup:a.pickup === 0, dropoff:b.dropoff === 0,
          pickupType:a.pickup, dropoffType:b.dropoff,
          sequenceFrom:a.seq, sequenceTo:b.seq, approximate:run.approximate, shapeId:trip.shapeId,
          shapeDistFrom:a.shapeDist, shapeDistTo:b.shapeDist,
          lineIndex:lineIndex.get(key), headsign:trip.headsign });
      }
    }
  }
  connections.sort((a,b)=>a.dep-b.dep || a.arr-b.arr || (a.trip<b.trip?-1:a.trip>b.trip?1:0));
  const connectedLineKeys = new Set(connections.map(c=>c.lineKey));
  const lines = lineMeta.map((l,i)=>({...l, index:i, hasConnections:connectedLineKeys.has(l.key)}));
  if (!connections.length) throw new Error('Im gewählten Zeitraum existieren keine planmäßigen Verbindungen. Erweitere das Zeitfenster oder prüfe Datum und Feed.');
  if (lines.some(l=>!l.hasConnections)) warnings.push('Mindestens eine aktive Linie hat im GTFS-Datensatz keine nutzbare Stop-to-Stop-Verbindung. Sie bleibt in der Gesamtzahl enthalten.');

  const blockedPairs = new Set(), transferRules = new Map(), explicitWalk = new Map();
  const pairKey = (a,b)=>a+'\u0000'+b;
  for (const t of transferRows) {
    if (!stopIndex.has(t.from) || !stopIndex.has(t.to)) continue;
    const a=stopIndex.get(t.from), b=stopIndex.get(t.to), pk=pairKey(a,b);
    if (!transferRules.has(pk)) transferRules.set(pk,[]);
    transferRules.get(pk).push(t);
    const specific=!!(t.fromTrip||t.toTrip||t.fromRoute||t.toRoute);
    if (t.type===3 && !specific) blockedPairs.add(pk);
    // Only generic transfer rows may create a generally usable walking edge.
    // Route-/trip-specific rules are evaluated while boarding, not applied globally.
    if (t.type!==3 && !specific && a!==b) {
      const meters=distanceMeters(stops[a],stops[b]);
      if(Number.isFinite(meters)) explicitWalk.set(pk,{from:a,to:b,meters,seconds:0,minTransfer:t.type===2?t.min:0});
      else warnings.push('Mindestens eine explizite GTFS-Transferverbindung hat keine Koordinaten; sie wird nicht mit einem erfundenen Null-Fußweg verwendet.');
    }
  }

  const meta = {
    agency:[...new Set([...agencies.values()].map(a=>a.name))].join(', ') || 'Unbekannt',
    timezone, feedVersion:feedInfo.feed_version || '',
    feedStart:feedInfo.feed_start_date || '', feedEnd:feedInfo.feed_end_date || '',
    publisher:feedInfo.feed_publisher_name || '',
    feedUrl:feedInfo.feed_publisher_url || '',
    serviceDate:day, activeServices:services.size,
    importedTrips:tripTable.size, tripRuns:totalTripRuns, connections:connections.length,
    stopCount:stops.length, lineCount:lines.length, approximateRuns:approxRuns, shapePoints,
    importMs:Math.round(performance.now()-started), warnings:[...new Set(warnings)]
  };
  return { stops, lines, connections, transferRules, blockedPairs, explicitWalk, transferRows, pathwayRows, shapes, pairKey, meta };
}

function makeWalkEdges(net, walkLimit, speedKmh) {
  const speed = Math.max(0.5, speedKmh || 4) / 3.6;
  const edges = Array.from({length:net.stops.length},()=>[]);
  const radius=Math.max(1,walkLimit), latStep=radius/111195;
  const cells=new Map();
  const validLats=net.stops.filter(s=>Number.isFinite(s.lat)).map(s=>s.lat);
  const meanLat=validLats.length?validLats.reduce((a,b)=>a+b,0)/validLats.length:0;
  const lonStep=latStep/Math.max(0.05,Math.cos(meanLat*Math.PI/180));
  const cellKey=(y,x)=>y+','+x;
  for (let i=0;i<net.stops.length;i++) {
    const s=net.stops[i];
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon)) continue;
    const key=cellKey(Math.floor(s.lat/latStep),Math.floor(s.lon/lonStep));
    if (!cells.has(key)) cells.set(key,[]);
    cells.get(key).push(i);
  }
  for (let i=0;i<net.stops.length;i++) {
    const a=net.stops[i];
    if (!Number.isFinite(a.lat) || !Number.isFinite(a.lon)) continue;
    const cy=Math.floor(a.lat/latStep), cx=Math.floor(a.lon/lonStep);
    for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
      const candidates=cells.get(cellKey(cy+dy,cx+dx))||[];
      for (const j of candidates) {
        if (j<=i) continue;
        const b=net.stops[j], d=distanceMeters(a,b);
        if (d>walkLimit || d<=0) continue;
        const ab=net.pairKey(i,j), ba=net.pairKey(j,i);
        const sec=d/speed;
        if (!net.blockedPairs.has(ab)) edges[i].push({to:j,meters:d,seconds:sec,minTransfer:0,kind:'Gehweg'});
        if (!net.blockedPairs.has(ba)) edges[j].push({to:i,meters:d,seconds:sec,minTransfer:0,kind:'Gehweg'});
      }
    }
  }
  for (const [pk,e] of net.explicitWalk) {
    const a=e.from;
    if (!net.blockedPairs.has(pk)) {
      const sec=Number.isFinite(e.meters) ? e.meters/speed : 0;
      edges[a].push({...e,seconds:sec,kind:'GTFS-Transfer'});
    }
  }
  const stopMap=new Map(net.stops.map((s,i)=>[s.id,i]));
  for (const p of net.pathwayRows) {
    const from=stopMap.get(p.from), to=stopMap.get(p.to);
    if (from===undefined || to===undefined || net.blockedPairs.has(net.pairKey(from,to))) continue;
    const measured=p.length>0?p.length:distanceMeters(net.stops[from],net.stops[to]);
    const hasKnownTime=p.traversal>0, hasKnownDistance=Number.isFinite(measured);
    if(!hasKnownDistance&&!hasKnownTime)continue;
    const sec=hasKnownTime?p.traversal:measured/speed;
    const meters=hasKnownDistance?measured:sec*speed;
    if(meters>walkLimit)continue;
    edges[from].push({to,meters,seconds:sec,minTransfer:0,kind:'GTFS-Pathway'});
    if(p.bidirectional&&!net.blockedPairs.has(net.pairKey(to,from)))edges[to].push({to:from,meters,seconds:sec,minTransfer:0,kind:'GTFS-Pathway'});
  }
  const edgePriority={'GTFS-Pathway':0,'GTFS-Transfer':1,'Gehweg':2};
  for(let i=0;i<edges.length;i++){
    const seen=new Set();
    edges[i].sort((a,b)=>(edgePriority[a.kind]??9)-(edgePriority[b.kind]??9)||a.seconds-b.seconds);
    edges[i]=edges[i].filter(e=>e.to!==i&&!seen.has(e.to)&&seen.add(e.to));
  }
  return edges;
}

const bitHas = (mask, index) => !!(mask[index >>> 5] & (1 << (index & 31)));
const maskSuperset = (a,b) => { for (let i=0;i<a.length;i++) if ((a[i] & b[i]) !== b[i]) return false; return true; };
const addBit = (mask,index) => { const copy=mask.slice(); copy[index>>>5] |= (1 << (index&31)); return copy; };
function compareLabel(a,b,weights) {
  return (b.weight-a.weight)||(a.arrival-b.arrival)||(a.transfers-b.transfers)||(a.walkMeters-b.walkMeters);
}
function storeLabel(list, candidate, limit, weights) {
  if (list.length>=limit && candidate.weight<=list.floor) return false;
  for (const old of list) {
    const sameTransferContext=old.lastTrip===candidate.lastTrip && old.transferFrom===candidate.transferFrom;
    if (sameTransferContext && maskSuperset(old.mask,candidate.mask) && old.arrival<=candidate.arrival && old.transfers<=candidate.transfers && old.walkMeters<=candidate.walkMeters && old.waitSeconds<=candidate.waitSeconds) return false;
  }
  for (let i=list.length-1;i>=0;i--) {
    const old=list[i], sameTransferContext=old.lastTrip===candidate.lastTrip && old.transferFrom===candidate.transferFrom;
    if (sameTransferContext && maskSuperset(candidate.mask,old.mask) && candidate.arrival<=old.arrival && candidate.transfers<=old.transfers && candidate.walkMeters<=old.walkMeters && candidate.waitSeconds<=old.waitSeconds) list.splice(i,1);
  }
  let i=list.length; while(i&&compareLabel(candidate,list[i-1])<0)i--;
  if(i>=limit)return false;
  list.splice(i,0,candidate); if(list.length>limit)list.pop();
  if(list.length===limit)list.floor=list[limit-1].weight;
  return true;
}

function transferRule(net, from, to, fromTrip, toTrip, fromRoute, toRoute) {
  const rows=net.transferRules.get(net.pairKey(from,to))||[];
  const matches=rows.filter(r=>(!r.fromTrip||r.fromTrip===fromTrip)&&(!r.toTrip||r.toTrip===toTrip)&&
    (!r.fromRoute||r.fromRoute===fromRoute)&&(!r.toRoute||r.toRoute===toRoute));
  if (!matches.length) return null;
  matches.sort((a,b)=>((b.fromTrip?1:0)+(b.toTrip?1:0)+(b.fromRoute?1:0)+(b.toRoute?1:0))-((a.fromTrip?1:0)+(a.toTrip?1:0)+(a.fromRoute?1:0)+(a.toRoute?1:0)));
  return matches[0];
}
function transferSeconds(net, l, c, defaultBuffer) {
  if (!l.lastTrip || (l.lastTrip===c.trip && !l.walkBefore)) return {ok:true,seconds:0,inSeat:false};
  const from=l.transferFrom??l.stop;
  if (net.blockedPairs.has(net.pairKey(from,c.from))) return {ok:false};
  const rule=transferRule(net,from,c.from,l.lastTripId,c.tripId,l.lastRoute,c.routeId);
  if (rule?.type===3) return {ok:false};
  if (rule?.type===4) return {ok:true,seconds:0,inSeat:true};
  if (rule?.type===1) return {ok:true,seconds:0,inSeat:false};
  const walkSeconds=l.walkBefore?.seconds||0;
  const minimumAfterWalk=rule?.type===2?Math.max(0,rule.min-walkSeconds):0;
  return {ok:true,seconds:Math.max(defaultBuffer,minimumAfterWalk),inSeat:false};
}

function routeCompare(a,b) {
  if (!b) return true;
  if (a.count!==b.count) return a.count>b.count;
  if (a.transfers!==b.transfers) return a.transfers<b.transfers;
  if (a.waitSeconds!==b.waitSeconds) return a.waitSeconds<b.waitSeconds;
  if (a.walkMeters!==b.walkMeters) return a.walkMeters<b.walkMeters;
  return a.arrival<b.arrival;
}
function buildRides(node) {
  const seq=[];
  for (let p=node;p;p=p.prev) seq.push(p);
  seq.reverse();
  const rides=[];
  for (const n of seq) {
    const c=n.connection;
    const last=rides.at(-1);
    if(last&&last.trip===c.trip&&last.toStop===c.from&&c.dep>=last.arrival-0.01){
      last.toStop=c.to; last.arrival=c.arr; last.shapeDistTo=c.shapeDistTo; last.segments++;
    } else {
      rides.push({ trip:c.trip, tripId:c.tripId, routeId:c.routeId, lineKey:c.lineKey,
        line:c.line, agency:c.agency, typeLabel:c.typeLabel, headsign:c.headsign,
        fromStop:c.from, toStop:c.to, departure:c.dep, arrival:c.arr,
        shapeId:c.shapeId||'', shapeDistFrom:c.shapeDistFrom, shapeDistTo:c.shapeDistTo,
        walkBefore:n.walkBefore||null,inSeatTransfer:!!n.inSeatTransfer,approximate:c.approximate,segments:1 });
    }
  }
  return rides;
}
function resultFromLabel(label, network, iterations, elapsed, targetCount, bufferSeconds, startSeconds, endSeconds, walkEdges, destinationStops) {
  const rides=buildRides(label.node);
  for (const ride of rides) {
    const points = network.shapes?.get(ride.shapeId) || [];
    let chosen = points;
    if (points.length > 1 && Number.isFinite(ride.shapeDistFrom) && Number.isFinite(ride.shapeDistTo)) {
      const low = Math.min(ride.shapeDistFrom, ride.shapeDistTo), high = Math.max(ride.shapeDistFrom, ride.shapeDistTo);
      const segment = points.filter(p=>Number.isFinite(p.dist) && p.dist>=low && p.dist<=high);
      if (segment.length >= 2) chosen = segment;
    }
    if (chosen.length > 320) chosen = chosen.filter((_,i)=>i===0 || i===chosen.length-1 || i%Math.ceil(chosen.length/320)===0);
    ride.shapePoints = chosen.map(p=>[p.lat,p.lon]);
    if (ride.shapeDistFrom > ride.shapeDistTo && ride.shapePoints.length > 1) ride.shapePoints.reverse();
  }
  const covered=new Set();
  for (const r of rides) covered.add(r.lineKey);
  const route={
    coverage:covered.size,targetCount,covered:[...covered],rides,endStopIndex:label.stop,
    transfers:label.transfers,
    walkingMeters:label.walkMeters, walkingSeconds:label.walkSeconds,
    waitingSeconds:label.waitSeconds, endTime:label.arrival,
    startTime:startSeconds,
    durationSeconds:rides.length ? label.arrival-startSeconds : 0,
    iterations, elapsedMs:elapsed
  };
  route.validation=validateRoute(route,network,bufferSeconds,startSeconds,endSeconds,walkEdges,destinationStops);
  return route;
}
function validateRoute(route, net, bufferSeconds, startSeconds, endSeconds, walkEdges, destinationStops) {
  const errors=[], warnings=[];
  if(!route.rides.length)errors.push('Es wurden keine Fahrten rekonstruiert.');
    const requiredTrips = new Set(
    route.rides.map(r => `${r.trip}\0${r.lineKey}`)
  );
  const tripEdgesByKey = new Map();

  for (const connection of net.connections) {
    const key = `${connection.trip}\0${connection.lineKey}`;
    if (!requiredTrips.has(key)) continue;

    let edges = tripEdgesByKey.get(key);
    if (!edges) tripEdgesByKey.set(key, edges = []);
    edges.push(connection);
  }

  for (const edges of tripEdgesByKey.values()) {
    edges.sort((a, b) => a.sequenceFrom - b.sequenceFrom);
  }

  const lineKeys = new Set(net.lines.map(line => line.key));
  if(destinationStops?.size&&!destinationStops.has(route.endStopIndex))errors.push('Die Route endet nicht an der ausgewählten Zielhaltestelle.');
  for (let i=0;i<route.rides.length;i++) {
    const r=route.rides[i];
    if (!Number.isFinite(r.departure)||!Number.isFinite(r.arrival)||r.arrival<r.departure) errors.push('Ungültige Zeitangabe in Fahrt '+(i+1)+'.');
    if (r.departure<startSeconds||r.arrival>endSeconds) errors.push('Fahrt '+(i+1)+' liegt außerhalb des gewählten Zeitfensters.');
    if (!net.stops[r.fromStop]||!net.stops[r.toStop]) errors.push('Unbekannte Haltestelle in Fahrt '+(i+1)+'.');
    if (!net.lines.some(l=>l.key===r.lineKey)) errors.push('Linie '+r.line+' gehört nicht zum aktiven Datensatz.');
    const tripEdges=net.connections.filter(c=>c.trip===r.trip&&c.lineKey===r.lineKey).sort((a,b)=>a.sequenceFrom-b.sequenceFrom);
    let firstIndex=tripEdges.findIndex(c=>c.from===r.fromStop&&Math.abs(c.dep-r.departure)<1.01), currentStop=r.fromStop, lastEdge=null;
    if(firstIndex<0) errors.push('Fahrt '+(i+1)+' ist im GTFS-Verbindungsgraphen nicht auffindbar.');
    else {
      for(let j=firstIndex;j<tripEdges.length&&currentStop!==r.toStop;j++){
        const c=tripEdges[j];
        if(c.from!==currentStop){errors.push('Fahrt '+(i+1)+' enthält eine unterbrochene Haltestellenfolge.');break;}
        if(lastEdge&&c.dep<lastEdge.arr-0.01){errors.push('Fahrt '+(i+1)+' enthält überlappende oder zeitlich rückwärts laufende Verbindungen.');break;}
        if(j===firstIndex&&!c.rtPickup)errors.push('Fahrt '+(i+1)+' erlaubt laut Echtzeit-/GTFS-Daten keinen Einstieg.');
        currentStop=c.to;lastEdge=c;
      }
      if(currentStop!==r.toStop||!lastEdge)errors.push('Fahrt '+(i+1)+' erreicht die angegebene Zielhaltestelle nicht über aufeinanderfolgende GTFS-Verbindungen.');
      else {
        if(!lastEdge.rtDropoff)errors.push('Fahrt '+(i+1)+' erlaubt laut Echtzeit-/GTFS-Daten keinen Ausstieg.');
        if(Math.abs(lastEdge.arr-r.arrival)>1.01)errors.push('Ankunftszeit von Fahrt '+(i+1)+' stimmt nicht mit der letzten GTFS-Verbindung überein.');
      }
    }
    if(r.walkBefore){
      const w=r.walkBefore, exists=(walkEdges?.[w.from]||[]).some(e=>e.to===w.to&&Math.abs(e.meters-w.meters)<1.5);
      if(!exists)errors.push('Fußweg vor Fahrt '+(i+1)+' ist im vorberechneten Gehgraphen nicht vorhanden.');
      if(!net.stops[w.from]||!net.stops[w.to])errors.push('Fußweg vor Fahrt '+(i+1)+' verweist auf eine unbekannte Haltestelle.');
    }
    if(r.approximate)warnings.push('Fahrt '+(i+1)+' basiert auf nicht-exakten GTFS-Frequenzintervallen.');
    if (i>0) {
      const prev=route.rides[i-1], walk=r.walkBefore?.seconds||0;
      const from=r.walkBefore?.from??prev.toStop, to=r.walkBefore?.to??r.fromStop;
      const rule=transferRule(net,from,to,prev.tripId,r.tripId,prev.routeId,r.routeId);
      if(rule?.type===3||net.blockedPairs.has(net.pairKey(from,to)))errors.push('Transfer zwischen Fahrt '+i+' und '+(i+1)+' ist laut GTFS nicht erlaubt.');
      const required=rule?.type===4||rule?.type===1?0:Math.max(bufferSeconds||0,rule?.type===2?Math.max(0,rule.min-walk):0);
      if(prev.arrival+walk+required>r.departure+0.01)errors.push('Anschluss zwischen Fahrt '+i+' und '+(i+1)+' unterschreitet den erforderlichen Umstiegspuffer.');
    }
  }
  if(route.coverage<route.targetCount)warnings.push('Nicht alle aktiven Linien wurden abgedeckt; das ist kein Beweis der Unmöglichkeit.');
  if(route.walkingMeters>0)warnings.push('Fußwege beruhen teilweise auf Luftlinien- oder GTFS-Pathway-Schätzungen.');
  return {valid:errors.length===0,errors,warnings:[...new Set(warnings)]};
}

function localMidnightEpoch(date, timezone) {
  const [y,m,d]=date.split('-').map(Number);
  const target=Date.UTC(y,m-1,d);
  let guess=target;
  const fmt=new Intl.DateTimeFormat('en-US',{timeZone:timezone||'Etc/UTC',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  for (let i=0;i<3;i++) {
    const parts=Object.fromEntries(fmt.formatToParts(new Date(guess)).map(p=>[p.type,p.value]));
    const represented=Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour,+parts.minute,+parts.second);
    guess += target-represented;
  }
  return guess/1000;
}
function applyRealtime(net,realtime) {
  for(const c of net.connections){c.dep=c.baseDep;c.arr=c.baseArr;c.rtCancelled=false;c.rtPickup=c.pickup;c.rtDropoff=c.dropoff;}
  if(!realtime)return;
  let midnight=0;
  try{midnight=localMidnightEpoch(net.meta.serviceDate,net.meta.timezone);}catch{return;}
  if(!realtime.stale&&!realtime.tripUpdatesStale){
    const cancelled=new Set(realtime.cancelledTrips||[]),delayByTrip=new Map((realtime.tripDelays||[]).map(x=>[x.tripId,Number(x.delay)||0]));
    const updates=new Map(),updatesByStop=new Map();
    for(const u of realtime.stopUpdates||[]){
      if(u.stopSequence!=null)updates.set(u.tripId+'|'+u.stopSequence,u);
      if(u.stopId)updatesByStop.set(u.tripId+'|'+u.stopId,u);
    }
    for(const c of net.connections){
      if(cancelled.has(c.tripId)){c.rtCancelled=true;continue;}
      const tripDelay=delayByTrip.get(c.tripId)||0;
      const from=updates.get(c.tripId+'|'+c.sequenceFrom)||updatesByStop.get(c.tripId+'|'+net.stops[c.from].id);
      const to=updates.get(c.tripId+'|'+c.sequenceTo)||updatesByStop.get(c.tripId+'|'+net.stops[c.to].id);
      const depEvent=from?.departureTime!=null?from.departureTime:from?.arrivalTime;
      const arrEvent=to?.arrivalTime!=null?to.arrivalTime:to?.departureTime;
      if(depEvent!=null)c.dep=depEvent-midnight;
      else if(from?.departureDelay!=null||from?.arrivalDelay!=null)c.dep=c.baseDep+(from.departureDelay??from.arrivalDelay);
      else if(tripDelay)c.dep=c.baseDep+tripDelay;
      if(arrEvent!=null)c.arr=arrEvent-midnight;
      else if(to?.arrivalDelay!=null||to?.departureDelay!=null)c.arr=c.baseArr+(to.arrivalDelay??to.departureDelay);
      else if(tripDelay)c.arr=c.baseArr+tripDelay;
      if(from?.skipped)c.rtPickup=false;
      if(to?.skipped)c.rtDropoff=false;
    }
  }
  if(!realtime.alertsStale){
    for(const alert of realtime.serviceAlerts||[]){
      if(Number(alert.effect)!==1)continue; // NO_SERVICE
      for(const selector of alert.informedEntity||alert.informed_entity||[]){
        const trip=selector.trip||{},routeId=selector.route_id||selector.routeId||trip.route_id||trip.routeId||'',
          tripId=trip.trip_id||trip.tripId||'',stopId=selector.stop_id||selector.stopId||'',
          agencyId=selector.agency_id||selector.agencyId||'',routeType=selector.route_type??selector.routeType,
          directionId=selector.direction_id??selector.directionId;
        const hasSelector=!!(routeId||tripId||stopId||agencyId||routeType!=null||directionId!=null);
        if(!hasSelector)continue;
        const periods=alert.activePeriods||alert.active_period||[];
        for(const c of net.connections){
          const depEpoch=midnight+c.dep,arrEpoch=midnight+c.arr;
          if(periods.length&& !periods.some(p=>(p.start==null||arrEpoch>=Number(p.start))&&(p.end==null||depEpoch<=Number(p.end))))continue;
          if(agencyId&&agencyId!==c.agencyId)continue;
          if(routeId&&routeId!==c.routeId)continue;
          if(tripId&&tripId!==c.tripId)continue;
          if(routeType!=null&&Number(routeType)!==Number(c.routeType))continue;
          if(directionId!=null&&String(directionId)!==String(c.direction))continue;
          if(stopId){
            if(stopId===net.stops[c.from].id)c.rtPickup=false;
            if(stopId===net.stops[c.to].id)c.rtDropoff=false;
          }else c.rtCancelled=true;
        }
      }
    }
  }
}

async function search(options) {
  if (!network) throw new Error('Bitte zuerst einen Fahrplan laden.');
  cancelled=false;
  const net=network, startSeconds=asInt(options.startSeconds,21600), endSeconds=asInt(options.endSeconds,86340);
  applyRealtime(net,options.realtime||null);
  const startName=(options.startName||'').trim().toLocaleLowerCase();
  const startStops=[];
  for(let i=0;i<net.stops.length;i++)if(net.stops[i].name.trim().toLocaleLowerCase()===startName)startStops.push(i);
  if(!startStops.length)throw new Error('Starthaltestelle nicht gefunden. Bitte einen Vorschlag aus der Liste auswählen.');
  const destinationName=(options.endName||'').trim().toLocaleLowerCase(),destinationStops=new Set();
  if(destinationName){for(let i=0;i<net.stops.length;i++)if(net.stops[i].name.trim().toLocaleLowerCase()===destinationName)destinationStops.add(i);
    if(!destinationStops.size)throw new Error('Zielhaltestelle nicht gefunden. Bitte einen Vorschlag aus der Liste auswählen.');}
  if (endSeconds<=startSeconds) throw new Error('Die späteste Endzeit muss nach der Startzeit liegen.');
  const excluded=new Set(options.excluded||[]);
  const modes=new Set(options.modes?.length?options.modes:['bus']);
  const activeLineSet=new Set(net.lines.filter(l=>modes.has(modeOf(l.type)) && !excluded.has(l.key)).map(l=>l.key));
  const targetCount=activeLineSet.size, W=Math.ceil(net.lines.length/32), duration=Math.max(1000,Math.min(300000,asInt(options.searchMs,60000)));
  const walkEdges=makeWalkEdges(net,Math.max(0,asInt(options.maxWalk,400)),asInt(options.walkSpeed,4));
  const started=performance.now(), deadline=started+duration;
  let maxPerStop=Math.max(4,Math.min(30,asInt(options.beamWidth,6)));
  let best=null, iteration=0, totalScanned=0, lastProgress=started, lastYield=started, shown=0, lastGain=started;
  const baseBuffer=Math.max(0,asInt(options.bufferSeconds,180));
  // Seltene und früh endende Linien zählen mehr; verfehlte Linien bekommen im nächsten Durchlauf Zuschlag.
  const runs=new Array(net.lines.length).fill(0), lastDep=new Array(net.lines.length).fill(0), penalty=new Array(net.lines.length).fill(0);
  for(const c of net.connections){ if(c.dep<startSeconds||c.arr>endSeconds)continue; runs[c.lineIndex]++; if(c.dep>lastDep[c.lineIndex])lastDep[c.lineIndex]=c.dep; }
  const median=runs.filter(Boolean).sort((a,b)=>a-b)[runs.filter(Boolean).length>>1]||0;
  const scarce=runs.map((n,i)=>1+(lastDep[i]<endSeconds-14400?1:0)+(n<median/2?0.5:0));
  const conns=net.connections.filter(c=>!c.rtCancelled&&activeLineSet.has(c.lineKey)&&c.dep>=startSeconds&&c.arr<=endSeconds&&c.arr>=c.dep);
  do {
    iteration++;
    maxPerStop=iteration===1?2:Math.max(4,Math.min(30,asInt(options.beamWidth,6))); // erster Durchlauf schnell
    let passBest=null; const seen=new Set();
    const weights=net.lines.map((_,i)=>(1+penalty[i])*scarce[i]*(0.85+Math.random()*0.3));
    const labels=Array.from({length:net.stops.length},()=>[]);
    const onboard=new Map();
    const rootMask=new Uint32Array(W);
    const root={mask:rootMask,count:0,arrival:startSeconds,transfers:0,waitSeconds:0,walkMeters:0,walkSeconds:0,
      lastTrip:null,lastTripId:null,lastRoute:null,transferFrom:null,stop:-1,node:null,walkBefore:null,weight:0};
    const addOffboard=(l,makeWalk=true)=>{
      let h=0; for(let k=0;k<l.mask.length;k++)h=(Math.imul(h,0x9E3779B1)^l.mask[k])|0; const key=(h>>>0)*2097152+l.stop; if(seen.has(key))return; seen.add(key);
      const at=labels[l.stop];
      storeLabel(at,l,maxPerStop,weights);
      if (makeWalk) {
        for (const edge of walkEdges[l.stop]||[]) {
          const target=labels[edge.to];
          if (target.length>=maxPerStop && l.weight<=target.floor) continue;
          const w={mask:l.mask,count:l.count,transfers:l.transfers,waitSeconds:l.waitSeconds,lastTrip:l.lastTrip,lastTripId:l.lastTripId,lastRoute:l.lastRoute,node:l.node,
            stop:edge.to, arrival:l.arrival+edge.seconds, walkMeters:l.walkMeters+edge.meters,
            walkSeconds:l.walkSeconds+edge.seconds, transferFrom:l.stop,
            walkBefore:{from:l.stop,to:edge.to,meters:edge.meters,seconds:edge.seconds,kind:edge.kind},
            weight:l.weight};
          storeLabel(labels[edge.to],w,maxPerStop,weights);
        }
      }
    };
    for (const s of startStops) {
      const l={...root,stop:s}; addOffboard(l,true);
    }
    let scanned=0;
    for (let ci=0;ci<conns.length;ci++) {
      if (cancelled) break;
      const c=conns[ci];
      if (ci%4000===0) {
        const now=performance.now();
        if (now-lastProgress>400) {
          const snap=best?{coverage:best.count,targetCount,endTime:best.arrival,transfers:best.transfers,walkMeters:best.walkMeters}:null;
          send('progress',{iteration,scanned:totalScanned,connections:net.connections.length,best:snap,elapsedMs:Math.round(now-started)});
          lastProgress=now;
        }
        if(now-lastYield>50){lastYield=now;await pause();}
        if (performance.now()>deadline) break;
      }
      if (c.rtCancelled || !activeLineSet.has(c.lineKey) || c.dep<startSeconds || c.arr>endSeconds || c.arr<c.dep) continue;
      const candidates=[];
      if (c.rtPickup) {
        for (const l of labels[c.from]) {
          if (l.arrival>c.dep) continue;
          const tr=transferSeconds(net,l,c,baseBuffer);
          if (!tr.ok || l.arrival+tr.seconds>c.dep) continue;
          candidates.push({l,transfer:tr,boarding:true});
        }
      }
      const on=onboard.get(c.trip)||[];
      for (const l of on) if (l.stop===c.from && l.arrival<=c.dep) candidates.push({l,transfer:{ok:true,seconds:0,inSeat:false},boarding:false});
      if (!candidates.length) { scanned++; totalScanned++; continue; }
      const nextOn=[];
      for (const item of candidates) {
        const l=item.l;
        const already=bitHas(l.mask,c.lineIndex);
        const mask=already?l.mask:addBit(l.mask,c.lineIndex);
        const gain=l.weight+(already?0:weights[c.lineIndex]), atTo=labels[c.to];
        if(atTo.length>=maxPerStop&&gain<=atTo.floor&&nextOn.length&&gain<=nextOn[nextOn.length-1].weight&&passBest&&l.count+1<=passBest.count)continue;
        const addTransfer=item.boarding && l.lastTrip && l.lastTrip!==c.trip && !item.transfer.inSeat ? 1 : 0;
        const gap=Math.max(0,c.dep-l.arrival-(item.transfer.seconds||0));
        const walkBefore=item.boarding ? l.walkBefore : null;
        const node={connection:c,prev:l.node,walkBefore,inSeatTransfer:!!(item.boarding&&item.transfer.inSeat)};
        const weight=l.weight+(already?0:weights[c.lineIndex]);
        const next={mask,count:l.count+(already?0:1),arrival:c.arr,transfers:l.transfers+addTransfer,
          waitSeconds:l.waitSeconds+gap,walkMeters:l.walkMeters,walkSeconds:l.walkSeconds,
          lastTrip:c.trip,lastTripId:c.tripId,lastRoute:c.routeId,transferFrom:c.to,stop:c.to,node,walkBefore:null,weight};
        storeLabel(nextOn,next,Math.max(3,Math.floor(maxPerStop/2)),weights);
        if (c.rtDropoff) {
          const off=next; addOffboard(off,true);
          if(!passBest||off.count>passBest.count)passBest=off;
          if((!destinationStops.size||destinationStops.has(off.stop))&&(!best||routeCompare(off,best)))best=off;
        }
      }
      onboard.set(c.trip,nextOn);
      scanned++; totalScanned++;
    }
    const now=performance.now();
    if (best && (!best.count || best.count===targetCount)) {
      // Keep searching until the budget expires: tie-breakers may improve.
    }
    send('progress',{iteration,scanned:totalScanned,connections:net.connections.length,
      best:best?{coverage:best.count,targetCount,endTime:best.arrival,transfers:best.transfers,walkMeters:best.walkMeters}:null,
      elapsedMs:Math.round(now-started)});
    // Zwischenergebnis sofort zeigen und aufhören, wenn sich nichts mehr tut.
    if(best&&best.count>shown){shown=best.count;lastGain=now;
      const part=resultFromLabel(best,net,iteration,Math.round(now-started),targetCount,baseBuffer,startSeconds,endSeconds,walkEdges,destinationStops);
      part.complete=part.coverage===targetCount;part.scannedConnections=totalScanned;part.cancelled=false;part.optimality='heuristic';send('partial',{result:part});}
    if(best&&now-lastGain>(best.count===targetCount?4000:Math.max(15000,duration/3)))break;
    if (cancelled || now>=deadline) break;
    for(let i=0;i<penalty.length;i++)penalty[i]=penalty[i]*0.92+(passBest&&bitHas(passBest.mask,i)?0:0.6);
  } while (performance.now()<deadline);

  if(!best)throw new Error(cancelled?'Suche abgebrochen. Es wurde noch keine passende Route gefunden.':(destinationStops.size?'Keine Route vom gewählten Start zur Zielhaltestelle im Zeitfenster gefunden. Das beweist nicht, dass keine Route existiert.':'Keine erreichbare Fahrt vom gewählten Startpunkt im Zeitfenster gefunden. Das beweist nicht, dass keine Route existiert.'));
  const elapsed=Math.round(performance.now()-started);
  const result=resultFromLabel(best,net,iteration,elapsed,targetCount,baseBuffer,startSeconds,endSeconds,walkEdges,destinationStops);
  result.scannedConnections=totalScanned;
  result.complete=result.coverage===targetCount;
  result.cancelled=cancelled;
  result.optimality='heuristic';
  send('result',{result});
}

self.onmessage = async event => {
  const msg=event.data||{};
  try {
    if (msg.type==='cancel') { cancelled=true; return; }
    if (msg.type==='load') {
      clearNetworkCache();
      cancelled=false;
      send('status',{message:'GTFS-Archiv wird entpackt und geprüft …'});
      archive=await JSZip.loadAsync(msg.buffer,{checkCRC32:false});
      network=await buildNetwork(loadOptions=msg.options||{});
      const stops=network.stops.map((s,i)=>({id:s.id,name:s.name,index:i,lat:s.lat,lon:s.lon}));
      const at=new Map(), modes=msg.options?.modes||['bus']; for(const c of network.connections){ if(!modes.includes(modeOf(c.routeType)))continue; const n=stops[c.from].name; at.has(n)||at.set(n,new Set()); at.get(n).add(c.lineKey);}
      const hub=[...at].sort((a,b)=>b[1].size-a[1].size)[0]?.[0]||'';
      send('loaded',{hub,meta:network.meta,stops,lines:network.lines.map(l=>({key:l.key,label:l.label,name:l.name,agency:l.agency,typeLabel:l.typeLabel,mode:modeOf(l.type),hasConnections:l.hasConnections})),
        stopNames:[...new Set(stops.map(s=>s.name))].sort((a,b)=>a.localeCompare(b,'de',{numeric:true}))});
    } else if (msg.type==='rebuild') {
      if (!archive) throw new Error('Kein Fahrplan im Worker gespeichert.');
      cancelled=false;
      send('status',{message:'Fahrplan wird für das neue Datum neu aufgebaut …'});
      network=await buildNetwork(loadOptions=msg.options||{});
      const stops=network.stops.map((s,i)=>({id:s.id,name:s.name,index:i,lat:s.lat,lon:s.lon}));
      send('loaded',{meta:network.meta,stops,lines:network.lines.map(l=>({key:l.key,label:l.label,name:l.name,agency:l.agency,typeLabel:l.typeLabel,mode:modeOf(l.type),hasConnections:l.hasConnections})),
        stopNames:[...new Set(stops.map(s=>s.name))].sort((a,b)=>a.localeCompare(b,'de',{numeric:true}))});
    } else if (msg.type==='search') {
      if(msg.options?.endSeconds>86400&&network&&!network.nextDay){send('status',{message:'Folgetag wird geladen …'});network=await buildNetwork({...loadOptions,nextDay:true});}
      await search(msg.options||{});
    }
  } catch (error) {
    send('error',{message:error?.message||String(error),stack:error?.stack||''});
  }
};
