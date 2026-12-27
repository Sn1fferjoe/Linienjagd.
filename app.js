(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const DB_NAME = 'linienjagd-3-cache';
  const DB_STORE = 'feeds';
  const WINNIPEG_URL = 'https://gtfs.winnipegtransit.com/google_transit.zip';
  const VBB_URL = 'https://unternehmen.vbb.de/gtfs';
  const FEEDS = {
    winnipeg: { id: 'winnipeg-static', name: 'Winnipeg Transit', url: WINNIPEG_URL, timezone: 'America/Winnipeg', rt: '' },
    vbb: { id: 'vbb-static', name: 'VBB Berlin-Brandenburg', url: VBB_URL, timezone: 'Europe/Berlin', rt: 'https://production.gtfsrt.vbb.de/data' }
  };
  const COLORS = ['#54d9ed', '#9a83ff', '#ffb86b', '#43d5ad', '#ed82b2', '#77a7ff', '#c4d86a'];
  const LOCAL_PROXY = ['localhost', '127.0.0.1'].includes(location.hostname);
  let worker = null, activeBlob = null, activeFeedId = null, networkData = null;
  let currentResult = null, excluded = new Set(), sourceInfo = null, searchActive = false;
  let map = null, mapLayers = null, realtimeData = null, realtimeFetchedAt = 0;
  let datePinned = false, refreshTimer = null, autoRefreshing = false, lastAutoRefresh = 0;

  function setStatus(id, text, kind = '') {
    const el = $(id); if (!el) return;
    el.textContent = text; el.className = 'status-line' + (kind ? ' ' + kind : '');
  }
  function setProgress(prefix, pct, text) {
    const wrap = $(prefix + 'Wrap'); wrap?.classList.remove('hidden');
    const bar = $(prefix === 'load' ? 'loadBar' : 'searchBar');
    if (bar) bar.style.width = (pct == null ? 0 : Math.max(0, Math.min(100, pct))) + '%';
    const label = $(prefix === 'load' ? 'loadText' : 'searchText'); if (label) label.textContent = text || '';
  }
  function localDateAtZone(zone) {
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(p => [p.type, p.value]));
      return `${parts.year}-${parts.month}-${parts.day}`;
    } catch { return new Date().toISOString().slice(0, 10); }
  }
  function parseClock(value) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
    if (!m || Number(m[2]) > 59 || Number(m[1]) > 99) throw new Error('Zeit bitte als HH:MM eingeben. Für nach Mitternacht z. B. 25:10 verwenden.');
    return Number(m[1]) * 3600 + Number(m[2]) * 60;
  }
  function fmtTime(sec) {
    if (!Number.isFinite(Number(sec))) return '–';
    const s = Math.max(0, Number(sec));
    return String(Math.floor(s / 3600)).padStart(2, '0') + ':' + String(Math.floor(s % 3600 / 60)).padStart(2, '0');
  }
  function fmtDuration(sec) {
    const n = Math.max(0, Math.round(Number(sec) || 0));
    return `${Math.floor(n / 3600)} h ${String(Math.floor(n % 3600 / 60)).padStart(2, '0')} min`;
  }
  function getModes() {
    return [...document.querySelectorAll('#modes input:checked')].map(el => el.value);
  }
  function getProxyBase() {
    return String(localStorage.getItem('lj3-proxy-base') || $('proxyBase')?.value || '').trim().replace(/\/+$/, '');
  }
  function endpoint(path, official) {
    if (LOCAL_PROXY) return '/api/' + path;
    const base = getProxyBase();
    return base ? base + '/' + path : official;
  }
  function dbOpen() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
  }
  async function dbGet(id) {
    const db = await dbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly'), req = tx.objectStore(DB_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null); req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  }
  async function dbPut(value) {
    const db = await dbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite'); tx.objectStore(DB_STORE).put(value);
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }
  async function dbDelete(id) {
    const db = await dbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite'); tx.objectStore(DB_STORE).delete(id);
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }
  function workerReady() {
    if (worker) return worker;
    try { worker = new Worker('./linienjagd-worker.js'); }
    catch (error) { throw new Error('Web Worker konnte nicht starten. Öffne die Website über GitHub Pages oder den lokalen Server, nicht als file://-Datei. ' + error.message); }
    worker.onmessage = onWorkerMessage;
    worker.onerror = event => {
      setStatus(searchActive ? 'searchStatus' : 'feedStatus', 'Worker-Fehler: ' + (event.message || 'Unbekannter Fehler'), 'error');
      searchActive = false; $('go').disabled = !networkData; $('stop').disabled = true;
    };
    return worker;
  }
  function onWorkerMessage(event) {
    const m = event.data || {};
    if (m.type === 'status') { setStatus('feedStatus', m.message); return; }
    if (m.type === 'error') {
      const target = searchActive ? 'searchStatus' : 'feedStatus';
      setStatus(target, m.message || 'Unbekannter Worker-Fehler', 'error');
      searchActive = false; $('go').disabled = !networkData; $('stop').disabled = true; return;
    }
    if (m.type === 'loadProgress') { setProgress('load', m.pct, 'GTFS wird gelesen: ' + Math.round(m.pct) + ' %'); return; }
    if (m.type === 'loaded') {
      networkData = m; currentResult = null; excluded.clear(); $('go').disabled = false; $('stop').disabled = true;
      $('stopNames').replaceChildren(...(m.stopNames || []).map(name => new Option(name)));
      if (!$('start').value && m.stopNames?.length) $('start').value = m.hub || m.stopNames[0];
      updateMetrics(m.meta); renderLines();
      const fetched = sourceInfo?.fetchedAt ? new Date(sourceInfo.fetchedAt).toLocaleString('de-DE') : 'Zeitpunkt unbekannt';
      setStatus('feedStatus', `GTFS erfolgreich importiert: ${m.meta.stopCount.toLocaleString('de-DE')} Haltestellen, ${m.meta.lineCount.toLocaleString('de-DE')} Linien und ${m.meta.importedTrips.toLocaleString('de-DE')} Fahrten. Import: ${m.meta.importMs} ms. Quelle geladen: ${fetched}.`, 'success');
      setStatus('searchStatus', 'Bereit. Start, Zeitfenster und Verkehrsmittel auswählen.');
      $('connectionLabel').textContent = 'GTFS geladen';
      if (!datePinned && m.meta.timezone && m.meta.timezone !== 'unbekannt') {
        const dateAtFeed = localDateAtZone(m.meta.timezone);
        if ($('date').value !== dateAtFeed) { $('date').value = dateAtFeed; datePinned = false; worker.postMessage({ type: 'rebuild', options: importOptions() }); }
      }
      return;
    }
    if (m.type === 'progress') {
      const best = m.best, pct = best ? 100 * best.coverage / Math.max(1, best.targetCount) : 0;
      setProgress('search', pct, `Durchlauf ${m.iteration} · ${Number(m.scanned).toLocaleString('de-DE')} geprüfte Verbindungen · ${best ? best.coverage + '/' + best.targetCount + ' Linien' : 'Suche läuft'} · ${fmtDuration(m.elapsedMs / 1000)}`);
      return;
    }
    if (m.type === 'partial') { currentResult = m.result; renderResult(m.result, true); return; }
    if (m.type === 'result') {
      currentResult = m.result; searchActive = false; $('go').disabled = false; $('stop').disabled = true;
      renderResult(m.result, false); return;
    }
  }
  function importOptions() {
    return { date: $('date').value, modes: getModes(), nextDay: /^(2[4-9]|[3-9]\d):/.test($('t1').value) };
  }
  async function loadBlob(blob, feedId, info) {
    if (!blob || blob.size < 4) throw new Error('Die GTFS-Datei ist leer oder zu klein.');
    const header = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    if (header[0] !== 0x50 || header[1] !== 0x4b) throw new Error('Die Antwort ist keine ZIP-Datei. Prüfe die GTFS-URL oder lade eine echte .zip-Datei hoch.');
    activeBlob = blob; activeFeedId = feedId; sourceInfo = info || {};
    localStorage.setItem('lj3-active-feed', feedId);
    networkData = null; currentResult = null; $('go').disabled = true; $('resultPanel').classList.add('hidden'); $('visuals').classList.add('hidden');
    setStatus('feedStatus', 'GTFS-ZIP wird an den Import-Worker übergeben …'); setProgress('load', 1, 'Archiv wird geprüft …');
    const buffer = await blob.arrayBuffer(); workerReady().postMessage({ type: 'load', buffer, options: importOptions() }, [buffer]);
  }
  async function fetchFeed() {
    const choice = $('feedChoice').value;
    let url, id, name, originalUrl;
    if (choice === 'custom') {
      const catalogFeed = window.LJ_SELECTED_FEED;
      originalUrl = $('customFeedUrl').value.trim();
      if (catalogFeed?.downloadUrl) {
        url = catalogFeed.downloadUrl;
        id = 'catalog-' + catalogFeed.id;
        name = catalogFeed.name || 'Öffentlicher GTFS-Feed';
      } else {
        if (!originalUrl) throw new Error('Wähle zuerst eine Stadt und einen öffentlichen Fahrplan aus.');
        url = originalUrl; id = 'custom-' + originalUrl; name = 'Eigene Quelle';
        localStorage.setItem('lj3-custom-url', originalUrl);
      }
    } else {
      const feed = FEEDS[choice]; originalUrl = feed.url; id = feed.id; name = feed.name;
      url = endpoint('feed/' + choice, originalUrl);
    }
    const old = await dbGet(id); setStatus('feedStatus', name + ': Datenquelle wird abgerufen …');
    let blob, fetchedAt = Date.now(), source = 'Netzwerk', refreshError = '';
    try {
      setStatus('feedStatus', name + ': Download läuft …');
      const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(90000) : undefined;
      const response = await fetch(url, { cache: 'no-cache', redirect: 'follow', signal: timeout });
      if (!response.ok) {
        const type = (response.headers.get('content-type') || '').toLowerCase();
        let detail = 'HTTP ' + response.status + ' ' + response.statusText;
        if (type.includes('json')) { try { const body = await response.json(); detail = body.detail || body.error || detail; } catch {} }
        throw new Error(detail);
      }
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/json')) throw new Error('Der Server hat eine Fehlermeldung statt einer ZIP-Datei geliefert.');
      const total = Number(response.headers.get('content-length') || 0);
      const chunks = []; let received = 0;
      if (response.body?.getReader) {
        const reader = response.body.getReader();
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          chunks.push(part.value); received += part.value.byteLength;
          const mb = (received / 1048576).toFixed(1);
          if (total > 0) setProgress('load', 100 * received / total, `GTFS-Download: ${mb} / ${(total / 1048576).toFixed(1)} MB`);
          else setStatus('feedStatus', `GTFS-Download läuft: ${mb} MB empfangen …`);
        }
        blob = new Blob(chunks, { type: 'application/zip' });
      } else blob = await response.blob();
      const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (signature[0] !== 0x50 || signature[1] !== 0x4b) throw new Error('Die Antwort ist keine gültige ZIP-Datei.');
      await dbPut({ id, blob, savedAt: fetchedAt, url: originalUrl, name, etag: response.headers.get('etag') || '' });
    } catch (error) {
      if (old?.blob) { blob = old.blob; fetchedAt = old.savedAt; source = 'lokaler Cache'; refreshError = error.message; }
      else if (!getProxyBase() && choice !== 'custom') {
        throw new Error('Der Cloudflare-Worker ist noch nicht konfiguriert. Trage seine HTTPS-Adresse im Bereich „Verbindung“ ein und teste den Proxy.');
      } else throw new Error('GTFS-Download fehlgeschlagen: ' + error.message + '. Prüfe Worker/Backend oder wähle einen anderen Betreiber.');
    }
    lastAutoRefresh = source === 'Netzwerk' ? Date.now() : fetchedAt;
    await loadBlob(blob, id, { name, url: originalUrl, fetchedAt, source, refreshError, catalogFeedId: window.LJ_SELECTED_FEED?.id || null, operator: window.LJ_SELECTED_FEED?.provider || '' });
  }
  function updateMetrics(meta) {
    $('metricLines').textContent = Number(meta.lineCount).toLocaleString('de-DE');
    $('metricStops').textContent = Number(meta.stopCount).toLocaleString('de-DE');
    $('metricConnections').textContent = Number(meta.connections).toLocaleString('de-DE');
    $('metricImport').textContent = (Number(meta.importMs) / 1000).toFixed(1) + ' s';
    $('metricLinesHint').textContent = meta.timezone || 'GTFS-Zeitzone';
    $('metricImportHint').textContent = meta.cacheHit ? 'Aus Worker-Cache' : 'Neu eingelesen';
    const metaBox = $('feedMeta'); metaBox.replaceChildren();
    const top = document.createElement('p'); top.className = 'hint';
    top.textContent = `${meta.publisher || meta.agency || 'Unbekannter Betreiber'} · ${meta.feedVersion ? 'Version ' + meta.feedVersion : 'Keine Feed-Version'} · ${meta.timezone || 'Zeitzone unbekannt'} · Betriebstag ${meta.serviceDate || $('date').value}`;
    metaBox.append(top);
    const grid = document.createElement('div'); grid.className = 'meta-grid';
    [['Haltestellen', meta.stopCount], ['Linien', meta.lineCount], ['Fahrten', meta.importedTrips], ['Verbindungen', meta.connections]].forEach(([label, value]) => {
      const item = document.createElement('div'); item.className = 'meta-item'; const b = document.createElement('b'); b.textContent = Number(value).toLocaleString('de-DE'); const s = document.createElement('small'); s.textContent = label; item.append(b, s); grid.append(item);
    });
    metaBox.append(grid);
    if (meta.warnings?.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'Hinweise: ' + meta.warnings.join(' '); metaBox.append(p); }
  }
  function renderLines() {
    const target = $('lineChips'); target.replaceChildren();
    if (!networkData?.lines?.length) { target.textContent = 'Noch keine Linien geladen.'; $('lineCountTag').textContent = '0 LINIEN'; return; }
    const filter = $('lineFilter').value.trim().toLocaleLowerCase();
    const shown = networkData.lines.filter(line => getModes().includes(line.mode) && (line.label + ' ' + line.agency).toLocaleLowerCase().includes(filter));
    for (const line of shown) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'line-chip' + (excluded.has(line.key) ? ' excluded' : '') + (!line.hasConnections ? ' no-service' : '');
      btn.textContent = line.label + (line.hasConnections ? '' : ' · ohne Fahrt'); btn.setAttribute('aria-pressed', String(!excluded.has(line.key)));
      btn.title = line.agency + ' · tippen zum Ein-/Ausschließen';
      btn.addEventListener('click', () => { if (excluded.has(line.key)) excluded.delete(line.key); else excluded.add(line.key); renderLines(); }); target.append(btn);
    }
    const note = document.createElement('span'); note.className = 'hint'; note.textContent = `${shown.length} von ${networkData.lines.length} Linien · ${excluded.size} ausgeschlossen`; target.append(note);
    $('lineCountTag').textContent = networkData.lines.length + ' LINIEN';
  }
  function searchOptions(rt) {
    return {
      date: $('date').value, startName: $('start').value.trim(), endName: $('destination').value.trim(),
      startSeconds: parseClock($('t0').value), endSeconds: parseClock($('t1').value),
      bufferSeconds: Math.round(Number($('buf').value || 0) * 60), walkSpeed: Number($('spd').value || 4),
      maxWalk: Number($('walk').value || 0), searchMs: Math.round(Number($('sec').value || 60) * 1000),
      beamWidth: Number($('beam').value || 6), modes: getModes(), excluded: [...excluded], realtime: rt || null
    };
  }
  function isVbbFeed() {
    if ($('feedChoice').value === 'vbb') return true;
    const identity = [sourceInfo?.name, sourceInfo?.operator, window.LJ_SELECTED_FEED?.name, window.LJ_SELECTED_FEED?.provider].filter(Boolean).join(' ').toLocaleLowerCase();
    return /\bvbb\b|verkehrsverbund berlin|berlin-brandenburg/.test(identity);
  }
  async function loadRealtime() {
    const url = isVbbFeed() ? endpoint('rt/vbb', FEEDS.vbb.rt) : '';
    if (!url) return null;
    if (realtimeData && Date.now() - realtimeFetchedAt < 60000) return realtimeData;
    try {
      setStatus('feedStatus', 'Optionale GTFS-Realtime-Daten werden geprüft …');
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const buffer = await response.arrayBuffer();
      const type = (response.headers.get('content-type') || '').toLowerCase();
      const message = type.includes('json') ? JSON.parse(new TextDecoder().decode(buffer)) : window.LinienjagdRealtime?.decodeFeed(buffer);
      if (!message) throw new Error('Kein unterstützter GTFS-Realtime-Decoder verfügbar.');
      const entities = message.entity || message.entities || [], stopUpdates = [], cancelledTrips = [], tripDelays = [], serviceAlerts = [];
      for (const entity of entities) {
        const update = entity.trip_update || entity.tripUpdate;
        if (update?.trip?.trip_id) {
          const tripId = update.trip.trip_id;
          if (Number(update.trip.schedule_relationship) === 3) cancelledTrips.push(tripId);
          if (update.delay != null) tripDelays.push({ tripId, delay: Number(update.delay) });
          for (const stop of update.stop_time_update || update.stopTimeUpdate || []) stopUpdates.push({ tripId, stopSequence: Number(stop.stop_sequence ?? stop.stopSequence), stopId: stop.stop_id || stop.stopId || '', arrivalTime: Number(stop.arrival?.time ?? NaN), departureTime: Number(stop.departure?.time ?? NaN), arrivalDelay: stop.arrival?.delay == null ? null : Number(stop.arrival.delay), departureDelay: stop.departure?.delay == null ? null : Number(stop.departure.delay), skipped: Number(stop.schedule_relationship) === 1 });
        }
        const alert = entity.alert;
        if (alert) serviceAlerts.push({ effect: Number(alert.effect), informedEntity: alert.informed_entity || alert.informedEntity || [], activePeriods: (alert.active_period || alert.activePeriod || []).map(p => ({ start: Number(p.start), end: Number(p.end) })) });
      }
      const stamp = Number(message.header?.timestamp || 0), age = stamp ? Math.max(0, Date.now() / 1000 - stamp) : Infinity;
      realtimeData = { stopUpdates, cancelledTrips, tripDelays, serviceAlerts, ageSeconds: age, tripUpdatesStale: age > 90, alertsStale: age > 600, stale: age > 90 };
      realtimeFetchedAt = Date.now();
      return realtimeData;
    } catch (error) { setStatus('feedStatus', 'Echtzeitdaten nicht verfügbar; die Suche nutzt den statischen Fahrplan. ' + error.message); return null; }
  }
  function renderResult(result, partial) {
    $('resultPanel').classList.remove('hidden'); $('visuals').classList.remove('hidden');
    const pct = Math.round(100 * result.coverage / Math.max(1, result.targetCount));
    setProgress('search', pct, `${partial ? 'Zwischenstand' : 'Suche beendet'} · ${result.iterations} Durchläufe · ${Number(result.scannedConnections).toLocaleString('de-DE')} Verbindungen geprüft · ${result.elapsedMs} ms`);
    $('resultBadge').textContent = result.complete ? 'ALL LINES' : `${result.coverage}/${result.targetCount} LINIEN`;
    $('resultBadge').style.color = result.complete ? '#8fe5cd' : '#ffc28b';
    setStatus('searchStatus', (result.complete ? 'Alle ausgewählten Linien wurden abgedeckt. ' : `Abdeckung: ${result.coverage} von ${result.targetCount} Linien. `) + (partial ? 'Suche läuft weiter …' : 'Suche beendet. Optimalität ist nicht bewiesen.'), result.complete ? 'success' : '');
    const stats = $('stats'); stats.replaceChildren();
    [['Abdeckung', `${result.coverage}/${result.targetCount}`], ['Fahrten', result.rides.length], ['Umstiege', result.transfers], ['Fußweg', (result.walkingMeters / 1000).toFixed(2) + ' km'], ['Wartezeit', fmtDuration(result.waitingSeconds)], ['Tourende', fmtTime(result.endTime)], ['Endhaltestelle', networkData.stops[result.endStopIndex]?.name || '–'], ['Dauer', fmtDuration(result.durationSeconds)], ['Rechenzeit', (result.elapsedMs / 1000).toFixed(1) + ' s']].forEach(([label, value]) => {
      const el = document.createElement('div'); el.className = 'stat'; const b = document.createElement('b'); b.textContent = value; const s = document.createElement('small'); s.textContent = label; el.append(b, s); stats.append(el);
    });
    const validation = $('validation'); validation.replaceChildren(); validation.classList.toggle('invalid', !result.validation.valid);
    const headline = document.createElement('b'); headline.textContent = result.validation.valid ? '✓ Unabhängige Plausibilitätsprüfung bestanden' : 'Prüfung meldet Fehler'; validation.append(headline);
    for (const msg of [...(result.validation.errors || []), ...(result.validation.warnings || [])]) { const p = document.createElement('p'); p.textContent = msg; validation.append(p); }
    const route = $('route'); route.replaceChildren();
    result.rides.forEach((ride, index) => {
      if (index > 0) {
        const previous = result.rides[index - 1], gap = ride.departure - previous.arrival, walk = ride.walkBefore;
        const p = document.createElement('li'); p.className = 'transfer';
        p.textContent = ride.inSeatTransfer ? 'Weiterfahrt im selben Fahrzeug' : `Umstieg: ${Math.round(gap / 60)} min` + (walk ? ` · ${Math.round(walk.meters)} m Fußweg` : ''); route.append(p);
      }
      const li = document.createElement('li'); const time = document.createElement('div'); time.className = 'time'; time.textContent = `${fmtTime(ride.departure)} – ${fmtTime(ride.arrival)}`;
      const line = document.createElement('div'); line.className = 'line'; line.textContent = `${ride.typeLabel || 'Linie'} ${ride.line}` + (ride.approximate ? ' · Frequenz-Näherung' : '');
      const stops = document.createElement('small'); stops.textContent = `${networkData.stops[ride.fromStop]?.name || '?'} → ${networkData.stops[ride.toStop]?.name || '?'} · ${ride.segments} Abschnitte`;
      const agency = document.createElement('small'); agency.textContent = `${ride.agency || ''}${ride.headsign ? ' · Richtung ' + ride.headsign : ''}`;
      li.append(time, line, stops, agency); route.append(li);
    });
    const covered = new Set(result.covered || []);
    const missing = networkData.lines.filter(line => getModes().includes(line.mode) && !excluded.has(line.key) && !covered.has(line.key));
    $('missing').textContent = missing.length ? missing.map(line => `${line.label} (${line.agency})`).join(' · ') : 'Keine fehlenden Linien.';
    $('copy').disabled = false; $('export').disabled = false;
    drawMap(result); drawTimeline(result);
    if (partial) $('resultPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function drawMap(result) {
    const stops = networkData?.stops || [];
    if (!window.L) { $('mapCaption').textContent = 'Die Kartenbibliothek konnte nicht geladen werden. Der visuelle Fahrplan bleibt verfügbar.'; return; }
    if (!map) {
      map = L.map('map', { scrollWheelZoom: false, preferCanvas: true }).setView([49.8951, -97.1384], 12);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
      mapLayers = L.layerGroup().addTo(map);
    }
    mapLayers.clearLayers();
    const allCoords = [];
    result.rides.forEach((ride, index) => {
      const from = stops[ride.fromStop], to = stops[ride.toStop];
      if (!from || !to || !Number.isFinite(from.lat) || !Number.isFinite(from.lon) || !Number.isFinite(to.lat) || !Number.isFinite(to.lon)) return;
      let points = Array.isArray(ride.shapePoints) && ride.shapePoints.length > 1 ? ride.shapePoints : [[from.lat, from.lon], [to.lat, to.lon]];
      if (points.length < 2) points = [[from.lat, from.lon], [to.lat, to.lon]];
      allCoords.push(...points);
      const color = COLORS[index % COLORS.length];
      L.polyline(points, { color, weight: 5, opacity: .9, lineCap: 'round', lineJoin: 'round' }).addTo(mapLayers);
      L.circleMarker([from.lat, from.lon], { radius: 4, color: '#061421', weight: 2, fillColor: color, fillOpacity: 1 }).bindPopup(`<b>${escapeHtml(ride.line)}</b><br>${escapeHtml(from.name)}<br>${fmtTime(ride.departure)}`).addTo(mapLayers);
      L.circleMarker([to.lat, to.lon], { radius: 4, color: '#061421', weight: 2, fillColor: color, fillOpacity: 1 }).bindPopup(`<b>${escapeHtml(ride.line)}</b><br>${escapeHtml(to.name)}<br>${fmtTime(ride.arrival)}`).addTo(mapLayers);
      if (ride.walkBefore) {
        const a = stops[ride.walkBefore.from], b = stops[ride.walkBefore.to];
        if (a && b && Number.isFinite(a.lat) && Number.isFinite(a.lon) && Number.isFinite(b.lat) && Number.isFinite(b.lon)) {
          const walkPoints = [[a.lat, a.lon], [b.lat, b.lon]];
          allCoords.push(...walkPoints);
          L.polyline(walkPoints, { color: '#f5c778', weight: 3, opacity: .95, dashArray: '5 7' }).bindPopup(`Fußweg · ${Math.round(ride.walkBefore.meters)} m`).addTo(mapLayers);
        }
      }
    });
    const firstRide = result.rides[0], lastRide = result.rides[result.rides.length - 1];
    const firstStop = firstRide ? stops[firstRide.fromStop] : null, lastStop = lastRide ? stops[lastRide.toStop] : null;
    if (firstStop && Number.isFinite(firstStop.lat) && Number.isFinite(firstStop.lon)) {
      L.circleMarker([firstStop.lat, firstStop.lon], { radius: 8, color: '#061421', weight: 2, fillColor: '#43d5ad', fillOpacity: 1 }).bindPopup('Startpunkt').addTo(mapLayers);
    }
    if (lastStop && Number.isFinite(lastStop.lat) && Number.isFinite(lastStop.lon)) {
      L.circleMarker([lastStop.lat, lastStop.lon], { radius: 8, color: '#061421', weight: 2, fillColor: '#ffb86b', fillOpacity: 1 }).bindPopup('Tourende').addTo(mapLayers);
    }
    if (allCoords.length) map.fitBounds(L.latLngBounds(allCoords).pad(.16), { maxZoom: 14 });
    else $('mapCaption').textContent = 'Für diese Route enthält der GTFS-Datensatz keine verwendbaren Haltestellenkoordinaten.';
    setTimeout(() => map?.invalidateSize(), 100);
    const hasShapes = result.rides.some(ride => ride.shapePoints?.length > 1);
    $('mapCaption').textContent = (hasShapes ? 'Liniengeometrie aus GTFS-shapes.txt; ' : 'Schematische Verbindung zwischen GTFS-Haltestellen; ') + 'gestrichelt = Fußweg. Straßengenaue Fußnavigation ist nicht Bestandteil der Routenoptimierung.';
  }
  function drawTimeline(result) {
    const target = $('timeline'); target.replaceChildren();
    result.rides.forEach((ride, index) => {
      if (index > 0) {
        const prev = result.rides[index - 1], walk = ride.walkBefore, gap = Math.max(0, ride.departure - prev.arrival);
        const transfer = document.createElement('div'); transfer.className = 'timeline-transfer';
        transfer.textContent = ride.inSeatTransfer ? 'Weiterfahrt ohne Umstieg' : `UMSTIEG · ${Math.round(gap / 60)} MIN` + (walk ? ` · ${Math.round(walk.meters)} M ZU FUSS` : ''); target.append(transfer);
      }
      const item = document.createElement('div'); item.className = 'timeline-item';
      const time = document.createElement('div'); time.className = 'timeline-time'; time.textContent = fmtTime(ride.departure);
      const rail = document.createElement('div'); rail.className = 'timeline-rail'; const dot = document.createElement('i'); dot.className = 'timeline-dot'; dot.style.background = COLORS[index % COLORS.length]; rail.append(dot);
      const card = document.createElement('div'); card.className = 'timeline-card'; const b = document.createElement('b'); b.textContent = `${ride.typeLabel || 'Linie'} ${ride.line}`;
      const s = document.createElement('small'); s.textContent = `${networkData.stops[ride.fromStop]?.name || '?'} → ${networkData.stops[ride.toStop]?.name || '?'}`;
      const t = document.createElement('small'); t.textContent = `${fmtTime(ride.departure)}–${fmtTime(ride.arrival)} · ${fmtDuration(ride.arrival - ride.departure)}`;
      card.append(b, s, t); item.append(time, rail, card); target.append(item);
    });
    if (result.rides.length) {
      const last = result.rides[result.rides.length - 1], item = document.createElement('div'); item.className = 'timeline-item';
      const time = document.createElement('div'); time.className = 'timeline-time'; time.textContent = fmtTime(last.arrival);
      const rail = document.createElement('div'); rail.className = 'timeline-rail'; const dot = document.createElement('i'); dot.className = 'timeline-dot'; dot.style.background = '#43d5ad'; rail.append(dot);
      const card = document.createElement('div'); card.className = 'timeline-card'; const b = document.createElement('b'); b.textContent = 'Ziel erreicht'; const s = document.createElement('small'); s.textContent = networkData.stops[result.endStopIndex]?.name || 'Endhaltestelle'; card.append(b, s); item.append(time, rail, card); target.append(item);
    }
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  function makeExport() {
    if (!currentResult || !networkData) return null;
    return {
      application: 'Linienjagd 3.0', generatedAt: new Date().toISOString(), source: sourceInfo || null,
      serviceDate: $('date').value, timezone: networkData.meta.timezone, heuristic: true,
      complete: currentResult.complete, coverage: currentResult.coverage, targetCount: currentResult.targetCount,
      metrics: { transfers: currentResult.transfers, walkingMeters: currentResult.walkingMeters, waitingSeconds: currentResult.waitingSeconds, endTime: fmtTime(currentResult.endTime), elapsedMs: currentResult.elapsedMs },
      validation: currentResult.validation,
      rides: currentResult.rides.map(ride => ({ ...ride, departureText: fmtTime(ride.departure), arrivalText: fmtTime(ride.arrival), fromName: networkData.stops[ride.fromStop]?.name, toName: networkData.stops[ride.toStop]?.name })),
      missing: $('missing').textContent
    };
  }
  function planText() {
    const data = makeExport(); if (!data) return '';
    return [`Linienjagd 3.0 · ${data.serviceDate}`, `Abdeckung: ${data.coverage}/${data.targetCount}`, `Umstiege: ${data.metrics.transfers} · Fußweg: ${(data.metrics.walkingMeters / 1000).toFixed(2)} km · Ende: ${data.metrics.endTime}`, '', ...data.rides.map((ride, i) => `${i + 1}. ${ride.departureText}–${ride.arrivalText} · ${ride.line} · ${ride.fromName} → ${ride.toName}`), '', `Validierung: ${data.validation.valid ? 'bestanden' : 'Fehler'}`].join('\n');
  }
  async function saveProxyAndTest() {
    const raw = $('proxyBase').value.trim().replace(/\/+$/, '');
    if (!raw) { localStorage.removeItem('lj3-proxy-base'); setStatus('feedStatus', 'Proxy-Adresse entfernt. GitHub Pages versucht direkte Feed-Downloads; CORS kann diese blockieren.'); return; }
    let parsed; try { parsed = new URL(raw); } catch { setStatus('feedStatus', 'Bitte eine gültige HTTPS-Worker-URL eintragen.', 'error'); return; }
    if (parsed.protocol !== 'https:') { setStatus('feedStatus', 'Der Cloudflare-Worker muss über HTTPS erreichbar sein.', 'error'); return; }
    localStorage.setItem('lj3-proxy-base', raw);
    if (window.LJ_SELECTED_FEED?.id) window.LJ_SELECTED_FEED.downloadUrl = raw + '/api/feeds/' + encodeURIComponent(window.LJ_SELECTED_FEED.id) + '/download';
    try {
      const response = await fetch(raw + '/health', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json(); if (!data.ok || data.service !== 'linienjagd-feed-proxy' || data.backendReachable !== true) throw new Error(data.error || 'Worker oder Python-Backend ist nicht vollständig erreichbar.');
      setStatus('feedStatus', 'Cloudflare-Worker erreichbar. GTFS-Downloads können jetzt über den Proxy laufen.', 'success');
      $('connectionLabel').textContent = 'Proxy verbunden';
    } catch (error) { setStatus('feedStatus', 'Worker-URL gespeichert, aber der Verbindungstest ist fehlgeschlagen: ' + error.message + '. Prüfe Deployment und URL.', 'error'); }
  }
  async function restoreCache() {
    try {
      $('proxyBase').value = localStorage.getItem('lj3-proxy-base') || '';
      $('customFeedUrl').value = localStorage.getItem('lj3-custom-url') || '';
      const activeId = localStorage.getItem('lj3-active-feed') || '';
      const cached = activeId ? await dbGet(activeId) : null;
      if (cached?.blob) {
        if (activeId === 'winnipeg-static') $('feedChoice').value = 'winnipeg';
        else if (activeId === 'vbb-static') $('feedChoice').value = 'vbb';
        else if (activeId.startsWith('custom-') || activeId.startsWith('catalog-')) $('feedChoice').value = 'custom';
        $('customFeedWrap').classList.toggle('hidden', $('feedChoice').value !== 'custom');
        await loadBlob(cached.blob, activeId, { name: cached.name || activeId, url: cached.url, fetchedAt: cached.savedAt, source: 'lokaler Cache' });
      }
      const stale = !cached || Date.now() - (cached.savedAt || 0) > 12 * 60 * 60 * 1000;
      if ($('autoUpdate').checked && stale && ($('feedChoice').value !== 'custom' || activeId.startsWith('catalog-')) && activeId !== 'manual-last' && (!activeId.startsWith('catalog-') || window.LJ_SELECTED_FEED?.downloadUrl)) await fetchFeed();
    } catch (error) { setStatus('feedStatus', 'Automatischer Start fehlgeschlagen: ' + error.message, 'error'); }
  }
  async function maybeRefresh() {
    if (!$('autoUpdate').checked || autoRefreshing || searchActive || activeFeedId === 'manual-last' || activeFeedId?.startsWith('custom-')) return;
    const age = Date.now() - (lastAutoRefresh || sourceInfo?.fetchedAt || 0);
    if (age < 12 * 60 * 60 * 1000) return;
    autoRefreshing = true; try { await fetchFeed(); } catch (error) { setStatus('feedStatus', 'Automatische Aktualisierung fehlgeschlagen: ' + error.message, 'error'); } finally { autoRefreshing = false; }
  }

  $('date').value = localDateAtZone('America/Winnipeg');
  $('feedChoice').addEventListener('change', () => {
    const custom = $('feedChoice').value === 'custom'; $('customFeedWrap').classList.toggle('hidden', !custom);
    if (!datePinned && FEEDS[$('feedChoice').value]?.timezone) $('date').value = localDateAtZone(FEEDS[$('feedChoice').value].timezone);
    realtimeData = null; realtimeFetchedAt = 0;
  });
  $('fetchFeed').addEventListener('click', async () => {
    $('fetchFeed').disabled = true; try { await fetchFeed(); } catch (error) { setStatus('feedStatus', error.message, 'error'); } finally { $('fetchFeed').disabled = false; }
  });
  $('saveProxy').addEventListener('click', saveProxyAndTest);
  $('file').addEventListener('change', async event => {
    const file = event.target.files?.[0]; if (!file) return;
    try { await loadBlob(file, 'manual-last', { name: file.name, url: 'Manueller Upload', fetchedAt: Date.now(), source: 'manueller Upload' }); await dbPut({ id: 'manual-last', blob: file, savedAt: Date.now(), name: file.name, url: 'manuell' }); }
    catch (error) { setStatus('feedStatus', 'Upload fehlgeschlagen: ' + error.message, 'error'); }
  });
  $('clearCache').addEventListener('click', async () => {
    try { if (activeFeedId) await dbDelete(activeFeedId); await dbDelete('manual-last'); localStorage.removeItem('lj3-active-feed'); setStatus('feedStatus', 'Lokaler Fahrplan-Cache gelöscht.'); }
    catch (error) { setStatus('feedStatus', 'Cache konnte nicht gelöscht werden: ' + error.message, 'error'); }
  });
  $('modes').addEventListener('change', () => { if (!getModes().length) $('modes').querySelector('input').checked = true; if (networkData) renderLines(); });
  $('lineFilter').addEventListener('input', renderLines);
  $('date').addEventListener('change', () => {
    datePinned = true; if (!activeBlob || !worker) return; clearTimeout(refreshTimer);
    setStatus('feedStatus', 'Betriebstag geändert. Fahrplan wird neu aufgebaut …'); networkData = null; $('go').disabled = true;
    refreshTimer = setTimeout(() => worker.postMessage({ type: 'rebuild', options: importOptions() }), 250);
  });
  $('go').addEventListener('click', async () => {
    try {
      if (!networkData) throw new Error('Bitte zuerst einen GTFS-Fahrplan laden.');
      const base = searchOptions(null); if (!base.startName) throw new Error('Bitte eine Starthaltestelle eintragen und einen Vorschlag auswählen.');
      if (base.endSeconds <= base.startSeconds) throw new Error('Die Endzeit muss nach der Startzeit liegen.');
      let rt = null;
      if (isVbbFeed() && $('date').value === localDateAtZone(networkData.meta.timezone)) rt = await loadRealtime();
      searchActive = true; currentResult = null; $('route').replaceChildren(); $('resultPanel').classList.add('hidden'); $('visuals').classList.add('hidden');
      $('go').disabled = true; $('stop').disabled = false; setProgress('search', 0, 'Suche wird gestartet …'); setStatus('searchStatus', 'Connection Scan läuft …');
      workerReady().postMessage({ type: 'search', options: searchOptions(rt) });
    } catch (error) { setStatus('searchStatus', error.message, 'error'); }
  });
  $('stop').addEventListener('click', () => { if (worker && searchActive) { worker.postMessage({ type: 'cancel' }); $('stop').disabled = true; setStatus('searchStatus', 'Abbruch angefordert …'); } });
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(planText()); $('copy').textContent = 'Kopiert ✓'; }
    catch { setStatus('searchStatus', 'Kopieren wurde vom Browser blockiert. Nutze den JSON-Export.', 'error'); }
  });
  $('export').addEventListener('click', () => {
    const data = makeExport(); if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), anchor = document.createElement('a'); anchor.href = url; anchor.download = `linienjagd-${data.serviceDate}.json`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('refreshPage').addEventListener('click', () => location.reload());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) maybeRefresh(); });
  setInterval(maybeRefresh, 30 * 60 * 1000);
  restoreCache();
})();