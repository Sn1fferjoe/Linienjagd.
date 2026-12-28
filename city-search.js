/* City and stop autocomplete. The GTFS catalogue is requested only after the user searches. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const BUILT_INS = [
    { id: 'winnipeg-static', name: 'Winnipeg Transit', city: 'Winnipeg, Manitoba, Canada', builtin: 'winnipeg', timezone: 'America/Winnipeg' },
    { id: 'vbb-static', name: 'Verkehrsverbund Berlin-Brandenburg', city: 'Berlin, Germany', builtin: 'vbb', timezone: 'Europe/Berlin' }
  ];
  const nativeFetch = window.fetch.bind(window);
  let catalog = [];
  let catalogRows = [];
  let catalogPromise = null;
  let cityTimer = 0;
  let cityResults = [];
  let activeCityIndex = -1;
  let stopResults = [];
  let activeStopIndex = -1;
  let chosenCity = null;
  let lastLoadStarted = 0;
  let successHandled = '';
  let searchStarted = 0;
  const archiveIds = new Map();
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('de-DE').trim();

  async function ensureCatalog() {
    if (catalog.length) return catalog;
    if (!catalogPromise) {
      catalogPromise = nativeFetch('./feeds.json', { cache: 'force-cache', signal: AbortSignal.timeout(25000) })
        .then(response => {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        })
        .then(rows => {
          if (!Array.isArray(rows)) throw new Error('Ungültiges Katalogformat');
          catalogRows = rows;
          catalog = rows.filter(row => Array.isArray(row) && row.length >= 3 && /^\d+$/.test(String(row[0])) && validArchiveUrl(String(row[2])))
            .map(row => {
              const label = String(row[1] || '').trim();
              const pieces = label.split('·').map(part => part.trim());
              const feed = {
                id: 'catalog-' + String(row[0]), catalogId: String(row[0]),
                city: pieces[0] || 'Unbekannte Stadt', name: pieces.slice(1).join(' · ') || label || 'GTFS-Verkehrsnetz',
                label, url: String(row[2]), sourceUrl: String(row[3] || '')
              };
              archiveIds.set(feed.url, feed.catalogId);
              return feed;
            });
          window.LJ_FEED_CATALOG = catalog;
          return catalog;
        })
        .catch(error => { catalogPromise = null; throw error; });
    }
    return catalogPromise;
  }

  function validArchiveUrl(raw) {
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' && url.hostname === 'storage.googleapis.com' &&
        url.pathname.startsWith('/storage/v1/b/mdb-latest/o/') &&
        url.pathname.toLowerCase().endsWith('.zip') && url.searchParams.get('alt') === 'media';
    } catch { return false; }
  }

  function catalogProxyUrl(originalUrl, id) {
    const host = location.hostname;
    const configured = String(localStorage.getItem('lj3-proxy-base') || window.LJ_PROXY || '').trim().replace(/\/+$/, '');
    if (configured) return configured + '/feed/catalog/' + encodeURIComponent(id);
    if (host === 'localhost' || host === '127.0.0.1') return '/api/feed/catalog/' + encodeURIComponent(id);
    return originalUrl;
  }

  // app.js still asks for feeds.json during a city load. Return the in-memory result instead of downloading it twice.
  // On an unexpected request, the first fetch is deferred until a user-triggered load asks for it.
  window.fetch = function(input, init) {
    const rawUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
    let parsed;
    try { parsed = new URL(rawUrl, location.href); } catch { parsed = null; }
    if (parsed && /(?:^|\/)feeds\.json$/.test(parsed.pathname)) {
      return ensureCatalog().then(() => new Response(JSON.stringify(catalogRows), {
        status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'force-cache' }
      }));
    }
    const id = archiveIds.get(rawUrl) || (parsed && archiveIds.get(parsed.href));
    const base = String(localStorage.getItem('lj3-proxy-base') || window.LJ_PROXY || '').trim().replace(/\/+$/, '');
    let baseOrigin = '';
    try { if (base) baseOrigin = new URL(base).origin; } catch { /* Invalid saved proxy: let the original fetch error surface. */ }
    const isFeedProxy = !!(parsed && baseOrigin && parsed.origin === baseOrigin && /^\/feed\/(?:winnipeg|vbb|catalog\/\d+)$/.test(parsed.pathname));
    const request = id ? nativeFetch(catalogProxyUrl(rawUrl, id), init) : nativeFetch(input, init);
    if (!id && !isFeedProxy) return request;
    return request.then(response => {
      if (!response || !response.ok) return response;
      return new Proxy(response, {
        get(target, property) {
          if (property === 'blob') return async () => {
            const started = performance.now();
            const blob = await target.blob();
            window.LJ_DOWNLOAD_MS = performance.now() - started;
            return blob;
          };
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        }
      });
    });
  };

  function setStatus(message) {
    const status = $('ljCitySelected');
    if (status) status.textContent = message;
  }
  function addNote(host, text) {
    const p = document.createElement('p'); p.className = 'suggestion-note'; p.textContent = text; host.append(p);
  }
  function scoreCity(feed, query) {
    const q = normalize(query), city = normalize(feed.city), name = normalize(feed.name), label = normalize(feed.label || '');
    if (!q) return 0;
    if (city === q) return 0;
    if (city.startsWith(q)) return 1;
    if (city.includes(q)) return 2;
    if (name.startsWith(q)) return 3;
    if (name.includes(q) || label.includes(q)) return 4;
    const tokens = q.split(/\s+/).filter(Boolean), all = normalize(feed.city + ' ' + feed.name);
    return tokens.every(token => all.includes(token)) ? 5 : Infinity;
  }
  function renderCityResults(query, loading = false) {
    const host = $('ljCityResults'), input = $('ljCitySearch');
    if (!host || !input) return;
    host.replaceChildren();
    const q = normalize(query);
    const matches = [...BUILT_INS, ...catalog].map(feed => ({ feed, score: scoreCity(feed, query) }))
      .filter(item => item.score !== Infinity)
      .sort((a, b) => a.score - b.score || a.feed.city.localeCompare(b.feed.city, 'de') || a.feed.name.localeCompare(b.feed.name, 'de'));
    const seen = new Set(); cityResults = [];
    for (const item of matches) {
      const key = normalize(item.feed.city + '|' + item.feed.name);
      if (seen.has(key)) continue;
      seen.add(key); cityResults.push(item.feed);
      if (cityResults.length >= 8) break;
    }
    activeCityIndex = -1;
    if (loading) addNote(host, 'Städte und GTFS-Netze werden gesucht …');
    else if (!q) addNote(host, 'z. B. Winnipeg, Berlin oder London');
    else if (!cityResults.length) addNote(host, 'Keine passende Stadt gefunden. Prüfe die Schreibweise oder suche nach dem Verkehrsunternehmen.');
    else cityResults.forEach((feed, index) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'suggestion-option'; button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', 'false'); button.dataset.index = String(index);
      const title = document.createElement('strong'); title.textContent = feed.city;
      const detail = document.createElement('small'); detail.textContent = feed.name + (feed.builtin ? ' · integrierter Feed' : ' · öffentlicher GTFS-Katalog');
      const arrow = document.createElement('span'); arrow.textContent = '↗'; arrow.setAttribute('aria-hidden', 'true');
      button.append(title, detail, arrow);
      button.addEventListener('pointerdown', event => event.preventDefault());
      button.addEventListener('click', () => chooseCity(feed));
      host.append(button);
    });
    const open = q.length > 0 || loading;
    host.classList.toggle('open', open); input.setAttribute('aria-expanded', String(open));
  }
  async function searchCities(query) {
    const q = String(query || '').trim();
    if (q.length < 2) { renderCityResults(q); return; }
    renderCityResults(q, true);
    try { await ensureCatalog(); renderCityResults(q); }
    catch (error) { renderCityResults(q); addNote($('ljCityResults'), 'Stadtkatalog nicht erreichbar: ' + error.message); }
  }
  function selectCityKey(index) {
    if (!cityResults.length) return;
    activeCityIndex = (index + cityResults.length) % cityResults.length;
    $('ljCityResults').querySelectorAll('.suggestion-option').forEach((el, i) => {
      const selected = i === activeCityIndex; el.setAttribute('aria-selected', String(selected));
      if (selected) el.scrollIntoView({ block: 'nearest' });
    });
  }
  function chooseCity(feed) {
    chosenCity = feed; window.LJ_CITY_SELECTED = feed;
    localStorage.setItem('lj3-city-selected', feed.id); localStorage.setItem('lj3-city-label', feed.city);
    if (feed.catalogId) archiveIds.set(feed.url, feed.catalogId);
    $('feedChoice').value = feed.builtin || 'custom';
    $('feedChoice').dispatchEvent(new Event('change', { bubbles: true }));
    $('customFeedUrl').value = feed.url || '';
    $('ljCitySearch').value = feed.city;
    $('ljCityResults').classList.remove('open'); $('ljCitySearch').setAttribute('aria-expanded', 'false');
    setStatus(feed.city + ' · ' + feed.name + ' · Fahrplan wird geladen');
    lastLoadStarted = performance.now(); successHandled = '';
    const start = $('start'); start.value = ''; start.disabled = true; start.placeholder = 'Fahrplan wird geladen …';
    $('startOptions').replaceChildren(); $('startOptions').classList.remove('open'); $('go').disabled = true;
    window.LJ_NETWORK_READY = false; window.dispatchEvent(new Event('lj:network-loading'));
    const loadButton = $('fetchFeed'); if (loadButton) loadButton.click();
  }

  function readStopNames() {
    const existing = $('stopNames');
    return window.LJ_STOP_NAMES || (existing ? Array.from(existing.options, option => option.value) : []);
  }
  function syncGoState() {
    const value = $('start')?.value.trim(), valid = !!value && readStopNames().some(name => name === value);
    const ready = !!window.LJ_NETWORK_READY && valid;
    if ($('go')) $('go').disabled = !ready;
    return valid;
  }
  function renderStopResults(query) {
    const host = $('startOptions'), input = $('start');
    if (!host || !input) return;
    host.replaceChildren();
    const names = readStopNames(), q = normalize(query);
    if (!q || !names.length) { host.classList.remove('open'); input.setAttribute('aria-expanded', 'false'); return; }
    const starts = [], contains = [];
    for (const name of names) {
      const candidate = normalize(name);
      if (candidate.startsWith(q)) starts.push(name);
      else if (candidate.includes(q)) contains.push(name);
      if (starts.length >= 8 && contains.length >= 8) break;
    }
    stopResults = [...starts, ...contains].slice(0, 8); activeStopIndex = -1;
    if (!stopResults.length) addNote(host, 'Keine passende Haltestelle. Prüfe die Schreibweise.');
    else stopResults.forEach((name, index) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'suggestion-option'; button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', 'false'); button.dataset.index = String(index);
      const title = document.createElement('strong'); title.textContent = name; button.append(title);
      button.addEventListener('pointerdown', event => event.preventDefault());
      button.addEventListener('click', () => chooseStop(name)); host.append(button);
    });
    host.classList.add('open'); input.setAttribute('aria-expanded', 'true');
  }
  function chooseStop(name) {
    $('start').value = name; $('startOptions').classList.remove('open'); $('start').setAttribute('aria-expanded', 'false');
    $('start').setAttribute('aria-label', 'Start-Haltestelle: ' + name); syncGoState();
  }

  function watchAppStatus() {
    const feed = $('feedStatus'), search = $('searchStatus'), progress = $('searchText');
    if (feed) new MutationObserver(() => {
      const value = feed.textContent || '';
      if (value.includes('GTFS erfolgreich importiert') && value !== successHandled) {
        successHandled = value;
        window.LJ_NETWORK_READY = true;
        const list = $('stopNames');
        const names = list ? Array.from(list.options, option => option.value) : [];
        window.LJ_STOP_NAMES = names;
        if (list && list.options.length > 180) list.replaceChildren(...names.slice(0, 180).map(name => new Option(name)));
        const input = $('start');
        input.value = '';
        input.disabled = !names.length;
        input.placeholder = names.length ? 'Start-Haltestelle wählen' : 'Keine Haltestellen verfügbar';
        if ($('metricLoad')) $('metricLoad').textContent = Number.isFinite(window.LJ_DOWNLOAD_MS) ? (window.LJ_DOWNLOAD_MS / 1000).toFixed(2) + ' s' : '—';
        const importMatch = value.match(/Import:\s*([\d.,]+)\s*ms/i);
        if (importMatch && $('metricImport')) $('metricImport').textContent = (Number(importMatch[1].replace(',', '.')) / 1000).toFixed(2) + ' s';
        if ($('metricSearch')) $('metricSearch').textContent = '—';
        syncGoState();
      }
    }).observe(feed, { childList: true, characterData: true, subtree: true });
    if (search) new MutationObserver(() => {
      const value = search.textContent || '';
      const active = value.includes('Connection Scan läuft') || value.includes('Suche läuft');
      $('stop')?.classList.toggle('hidden', !active);
      if (value.includes('Suche beendet')) searchStarted = 0;
    }).observe(search, { childList: true, characterData: true, subtree: true });
    if (progress) new MutationObserver(() => {
      const value = progress.textContent || '';
      const match = value.match(/([\d.,]+)\s*ms/i);
      if (match && $('metricSearch')) $('metricSearch').textContent = (Number(match[1].replace(',', '.')) / 1000).toFixed(2) + ' s';
    }).observe(progress, { childList: true, characterData: true, subtree: true });
    $('go')?.addEventListener('click', () => { searchStarted = performance.now(); });
  }

  function init() {
    const cityInput = $('ljCitySearch'), startInput = $('start');
    if (!cityInput || !startInput) return;
    cityInput.addEventListener('input', () => { clearTimeout(cityTimer); cityTimer = setTimeout(() => searchCities(cityInput.value), 180); });
    cityInput.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' && cityResults.length) { event.preventDefault(); selectCityKey(activeCityIndex + 1); }
      else if (event.key === 'ArrowUp' && cityResults.length) { event.preventDefault(); selectCityKey(activeCityIndex - 1); }
      else if (event.key === 'Enter' && cityResults.length) { event.preventDefault(); chooseCity(cityResults[Math.max(0, activeCityIndex)]); }
      else if (event.key === 'Escape') $('ljCityResults').classList.remove('open');
    });
    cityInput.addEventListener('focus', () => { if (cityInput.value.trim().length >= 2) searchCities(cityInput.value); });
    startInput.addEventListener('input', () => { renderStopResults(startInput.value); syncGoState(); });
    startInput.addEventListener('focus', () => { if (startInput.value.trim()) renderStopResults(startInput.value); });
    startInput.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' && stopResults.length) { event.preventDefault(); activeStopIndex = Math.min(stopResults.length - 1, activeStopIndex + 1); }
      else if (event.key === 'ArrowUp' && stopResults.length) { event.preventDefault(); activeStopIndex = activeStopIndex <= 0 ? stopResults.length - 1 : activeStopIndex - 1; }
      else if (event.key === 'Enter' && stopResults.length) { event.preventDefault(); chooseStop(stopResults[Math.max(0, activeStopIndex)]); }
      else if (event.key === 'Escape') $('startOptions').classList.remove('open');
      $('startOptions').querySelectorAll('.suggestion-option').forEach((item, index) => item.setAttribute('aria-selected', String(index === activeStopIndex)));
    });
    startInput.addEventListener('blur', () => setTimeout(() => { $('startOptions')?.classList.remove('open'); startInput.setAttribute('aria-expanded', 'false'); }, 90));
    window.addEventListener('lj:network-loading', () => { window.LJ_NETWORK_READY = false; startInput.disabled = true; startInput.placeholder = 'Fahrplan wird geladen …'; $('go').disabled = true; });
    watchAppStatus();
    renderCityResults('');
    const savedCity = localStorage.getItem('lj3-city-label');
    if (savedCity) cityInput.value = savedCity;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
