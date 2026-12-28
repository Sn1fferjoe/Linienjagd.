/* Linienjagd city search add-on. Load this before app.js. */
(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const BUILT_INS = [
    { id: 'winnipeg-static', name: 'Winnipeg Transit', city: 'Winnipeg, Manitoba, CA', label: 'Winnipeg, Manitoba, CA · Winnipeg Transit', builtin: 'winnipeg' },
    { id: 'vbb-static', name: 'Verkehrsverbund Berlin-Brandenburg (VBB)', city: 'Berlin, DE', label: 'Berlin, DE · Verkehrsverbund Berlin-Brandenburg (VBB)', builtin: 'vbb' }
  ];

  let catalog = [];
  let catalogReady = false;
  let searchTimer = null;
  let selectedFeed = BUILT_INS[0];
  const archiveIds = new Map();
  const nativeFetch = window.fetch.bind(window);

  function normalize(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('de-DE')
      .trim();
  }

  function validArchiveUrl(raw) {
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' &&
        url.hostname === 'storage.googleapis.com' &&
        url.pathname.startsWith('/storage/v1/b/mdb-latest/o/') &&
        url.pathname.toLowerCase().endsWith('.zip') &&
        url.searchParams.get('alt') === 'media';
    } catch {
      return false;
    }
  }

  function getCatalogProxyUrl(originalUrl, id) {
    const host = location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return '/api/feed/catalog/' + encodeURIComponent(id);
    }
    const configured = String(localStorage.getItem('lj3-proxy-base') || window.LJ_PROXY || '').trim().replace(/\/+$/, '');
    if (configured) return configured + '/feed/catalog/' + encodeURIComponent(id);
    // The direct URL is retained as a fallback, but the browser may reject it via CORS.
    return originalUrl;
  }

  // The app's existing loader still handles caching, ZIP validation and worker import.
  // Only public catalogue URLs are rewritten to the restricted proxy route.
  window.fetch = function(input, init) {
    const rawUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
    const id = archiveIds.get(rawUrl);
    if (id) return nativeFetch(getCatalogProxyUrl(rawUrl, id), init);
    return nativeFetch(input, init);
  };

  function addStyles() {
    if ($('ljCityStyles')) return;
    const style = document.createElement('style');
    style.id = 'ljCityStyles';
    style.textContent = `
      #data .feed-grid > label:first-child{display:none!important}
      .lj-city-box{margin:0 0 16px}
      .lj-city-label{display:block;color:#a6bfd3;font-size:11px;font-weight:700;letter-spacing:.02em}
      .lj-city-input{display:block;width:100%;margin-top:7px;padding:12px 14px;border:1px solid rgba(152,188,220,.22);border-radius:11px;background:rgba(4,16,29,.72);color:#e7f4ff;font:500 14px 'DM Sans',sans-serif;outline:none;box-shadow:inset 0 2px 8px rgba(0,0,0,.18)}
      .lj-city-input:focus{border-color:rgba(78,216,245,.7);box-shadow:0 0 0 3px rgba(78,216,245,.1)}
      .lj-city-results{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px;max-height:280px;overflow:auto}
      .lj-city-result{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-width:0;padding:11px 13px;border:1px solid rgba(142,180,214,.16);border-radius:11px;background:rgba(4,16,30,.48);color:#d9eaf8;text-align:left;cursor:pointer}
      .lj-city-result:hover,.lj-city-result[aria-selected="true"]{border-color:rgba(78,216,245,.58);background:rgba(39,153,190,.13)}
      .lj-city-result:focus-visible{outline:2px solid #55dff3;outline-offset:2px}
      .lj-city-result strong{font:700 12px 'Space Grotesk',sans-serif;line-height:1.35}
      .lj-city-result small{color:#8ea9c1;font-size:10px;line-height:1.45}
      .lj-city-note{grid-column:1/-1;margin:2px;color:#7894ad;font-size:10px;line-height:1.5}
      .lj-city-selected{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:11px;padding:10px 12px;border:1px solid rgba(78,216,193,.17);border-radius:10px;background:rgba(40,187,165,.06);color:#9bded2;font-size:11px}
      .lj-city-secondary{border:0;background:none;color:#88b9d7;font-size:10px;font-weight:700;cursor:pointer;padding:4px}
      .lj-city-custom{display:none;margin-top:10px}
      .lj-city-custom.open{display:block}
      #data #customFeedWrap.lj-city-shown{display:block!important}
      @media(max-width:720px){.lj-city-results{grid-template-columns:1fr;max-height:320px}.lj-city-selected{align-items:flex-start;flex-direction:column;gap:5px}}
    `;
    document.head.append(style);
  }

  function setStatus(message, isError = false) {
    const status = $('feedStatus');
    if (!status) return;
    status.textContent = message;
    status.className = 'status-line' + (isError ? ' error' : '');
  }

  function getCandidates(query) {
    const all = [...BUILT_INS, ...catalog];
    const tokens = normalize(query).split(/\s+/).filter(Boolean);
    if (!tokens.length) return [selectedFeed, ...BUILT_INS];
    return all
      .map(feed => {
        const searchable = normalize(feed.city + ' ' + feed.name + ' ' + feed.label);
        if (tokens.some(token => !searchable.includes(token))) return null;
        const city = normalize(feed.city);
        const whole = normalize(query);
        const score = city === whole ? 0 : city.startsWith(whole) ? 1 : city.includes(whole) ? 2 : 3;
        return { feed, score };
      })
      .filter(Boolean)
      .sort((a, b) => a.score - b.score || a.feed.city.localeCompare(b.feed.city, 'de') || a.feed.name.localeCompare(b.feed.name, 'de'))
      .map(item => item.feed);
  }

  function renderResults(query) {
    const host = $('ljCityResults');
    if (!host) return;
    host.replaceChildren();
    const seen = new Set();
    const unique = [];
    for (const feed of getCandidates(query)) {
      const key = normalize(feed.city + '|' + feed.name);
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(feed);
    }

    if (!normalize(query)) {
      const note = document.createElement('p');
      note.className = 'lj-city-note';
      note.textContent = 'Schnellwahl: Winnipeg und Berlin. Weitere Städte aus dem öffentlichen GTFS-Katalog werden ebenfalls durchsucht.';
      host.append(note);
    }

    if (!unique.length) {
      const note = document.createElement('p');
      note.className = 'lj-city-note';
      note.textContent = catalogReady
        ? 'Keine passende GTFS-Quelle gefunden. Suche auch nach dem Verkehrsunternehmen oder dem Land.'
        : 'Der öffentliche Stadtkatalog wird geladen …';
      host.append(note);
      return;
    }

    for (const feed of unique.slice(0, 10)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lj-city-result';
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(feed.id === selectedFeed.id));
      const title = document.createElement('strong');
      title.textContent = feed.city;
      const detail = document.createElement('small');
      detail.textContent = feed.name + (feed.builtin ? ' · integrierte Quelle' : ' · öffentlicher GTFS-Katalog');
      button.append(title, detail);
      button.addEventListener('click', () => chooseFeed(feed));
      host.append(button);
    }

    if (unique.length > 10) {
      const note = document.createElement('p');
      note.className = 'lj-city-note';
      note.textContent = unique.length + ' Treffer. Verfeinere die Suche, um den gewünschten Betreiber zu finden.';
      host.append(note);
    }
  }

  function chooseFeed(feed) {
    selectedFeed = feed;
    const choice = $('feedChoice');
    const customWrap = $('customFeedWrap');
    const customUrl = $('customFeedUrl');
    if (!choice || !customWrap || !customUrl) return;

    if (feed.builtin) {
      choice.value = feed.builtin;
      customWrap.classList.remove('lj-city-shown');
      customWrap.classList.add('hidden');
    } else {
      choice.value = 'custom';
      customUrl.value = feed.url;
      customWrap.classList.remove('hidden');
      customWrap.classList.add('lj-city-shown');
      archiveIds.set(feed.url, String(feed.catalogId));
    }

    localStorage.setItem('lj3-city-selected', feed.id);
    const selected = $('ljCitySelected');
    if (selected) selected.textContent = 'Ausgewählt: ' + feed.name + ' · ' + feed.city;
    renderResults($('ljCitySearch').value);

    if (feed.builtin) {
      setStatus('Quelle ausgewählt: ' + feed.name + '. Der vorhandene offizielle Feed wird geladen …');
    } else {
      const proxy = String(localStorage.getItem('lj3-proxy-base') || '').trim();
      if (!proxy && !['localhost', '127.0.0.1'].includes(location.hostname)) {
        setStatus('Quelle ausgewählt. Für den Download dieser Stadt muss der Cloudflare-Worker die neue Katalog-Route enthalten. Ohne Proxy kann der Browser den ZIP-Download per CORS blockieren.');
      } else {
        setStatus('GTFS-Quelle ausgewählt: ' + feed.name + '. Download wird gestartet …');
      }
    }

    // Trigger the app's original loader; it still validates the ZIP and imports it in its worker.
    const fetchButton = $('fetchFeed');
    if (fetchButton) fetchButton.click();
  }

  async function loadCatalog() {
    try {
      const response = await nativeFetch('./feeds.json', { cache: 'no-cache', signal: AbortSignal.timeout(25000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error('Ungültiges Katalogformat');
      catalog = rows.filter(row => Array.isArray(row) && row.length >= 3 && /^\d+$/.test(String(row[0])) && validArchiveUrl(String(row[2])))
        .map(row => {
          const label = String(row[1] || '').trim();
          const pieces = label.split('·').map(part => part.trim());
          const feed = {
            id: 'catalog-' + String(row[0]),
            catalogId: String(row[0]),
            city: pieces[0] || 'Unbekannter Ort',
            name: pieces.slice(1).join(' · ') || label,
            label,
            url: String(row[2]),
            sourceUrl: String(row[3] || '')
          };
          archiveIds.set(feed.url, feed.catalogId);
          return feed;
        });
      catalogReady = true;
      renderResults($('ljCitySearch').value);

      const savedId = localStorage.getItem('lj3-city-selected');
      if (savedId) {
        const saved = catalog.find(feed => feed.id === savedId);
        if (saved && $('feedChoice').value === 'custom') {
          selectedFeed = saved;
          $('customFeedUrl').value = saved.url;
          $('customFeedWrap').classList.add('hidden', 'lj-city-shown');
          const selected = $('ljCitySelected');
          if (selected) selected.textContent = 'Ausgewählt: ' + saved.name + ' · ' + saved.city;
        }
      }
    } catch (error) {
      catalogReady = true;
      const note = document.createElement('p');
      note.className = 'lj-city-note';
      note.textContent = 'Der GTFS-Stadtkatalog konnte nicht geladen werden: ' + error.message;
      $('ljCityResults')?.replaceChildren(note);
    }
  }

  function init() {
    const dataPanel = $('data');
    const grid = dataPanel?.querySelector('.feed-grid');
    if (!grid || $('ljCityBox')) return;
    addStyles();

    const box = document.createElement('section');
    box.id = 'ljCityBox';
    box.className = 'lj-city-box';
    box.innerHTML = `
      <label class="lj-city-label" for="ljCitySearch">Stadt oder Verkehrsnetz eingeben</label>
      <input id="ljCitySearch" class="lj-city-input" type="search" autocomplete="off" spellcheck="false" placeholder="z. B. Winnipeg, Berlin, London oder New York">
      <div id="ljCityResults" class="lj-city-results" role="listbox" aria-label="Gefundene GTFS-Verkehrsnetze"></div>
      <div class="lj-city-selected"><span id="ljCitySelected">Ausgewählt: Winnipeg Transit · Winnipeg, Manitoba, CA</span><button type="button" id="ljCustomToggle" class="lj-city-secondary">Eigene GTFS-URL verwenden</button></div>
    `;
    grid.parentNode.insertBefore(box, grid);

    $('ljCitySearch').addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => renderResults($('ljCitySearch').value), 160);
    });
    $('ljCustomToggle').addEventListener('click', () => {
      const wrap = $('customFeedWrap');
      if (!wrap) return;
      const opening = wrap.classList.contains('hidden');
      wrap.classList.toggle('hidden', !opening);
      wrap.classList.toggle('lj-city-shown', opening);
      $('feedChoice').value = opening ? 'custom' : (selectedFeed.builtin || 'custom');
      if (opening) $('ljCitySelected').textContent = 'Eigene GTFS-Quelle';
      else $('ljCitySelected').textContent = 'Ausgewählt: ' + selectedFeed.name + ' · ' + selectedFeed.city;
    });
    renderResults('');
    loadCatalog();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
