(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const STORAGE = 'lj3-selected-catalog-feed';
  let geoAbort = null;
  let debounce = null;
  let requestSequence = 0;
  let activePlace = null;

  function apiBase() {
    return String(localStorage.getItem('lj3-proxy-base') || $('proxyBase')?.value || '').trim().replace(/\/+$/, '');
  }
  function apiUrl(path, query) {
    const base = apiBase();
    if (!base) throw new Error('Der Cloudflare-Worker ist noch nicht verbunden. Trage seine HTTPS-Adresse unten bei „Verbindung“ ein und teste sie.');
    return base + path + (query ? '?' + new URLSearchParams(query).toString() : '');
  }
  function create(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function status(message, kind = '') {
    const el = $('citySearchStatus');
    if (el) { el.textContent = message; el.className = 'city-search-status' + (kind ? ' ' + kind : ''); }
  }
  function restoreSelection() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE) || 'null');
      if (saved?.id && saved?.name) {
        const base = apiBase();
        window.LJ_SELECTED_FEED = { ...saved, downloadUrl: base ? base + '/api/feeds/' + encodeURIComponent(saved.id) + '/download' : '' };
        activePlace = saved.place || null;
      }
    } catch { localStorage.removeItem(STORAGE); }
  }
  restoreSelection();

  async function getJson(url, signal) {
    const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store', signal });
    const type = (response.headers.get('content-type') || '').toLowerCase();
    if (!response.ok) {
      let detail = 'HTTP ' + response.status;
      if (type.includes('json')) {
        try { const body = await response.json(); detail = body.detail || body.error || detail; } catch { /* keep status */ }
      }
      throw new Error(detail);
    }
    if (!type.includes('json')) throw new Error('Der Server hat keine JSON-Antwort zurückgegeben. Prüfe Worker und Backend-URL.');
    return response.json();
  }

  function renderPlaces(places, target) {
    target.replaceChildren();
    if (!places.length) { target.append(create('p', 'city-empty', 'Keine passenden Städte gefunden. Versuche einen vollständigen Stadtnamen.')); return; }
    places.forEach(place => {
      const button = create('button', 'city-choice');
      button.type = 'button';
      button.append(create('strong', '', place.name), create('small', '', [place.state, place.country].filter(Boolean).join(' · ')));
      button.addEventListener('click', () => selectPlace(place));
      target.append(button);
    });
  }

  async function searchCities(query) {
    if (geoAbort) geoAbort.abort();
    geoAbort = new AbortController();
    const sequence = ++requestSequence;
    const results = $('citySearchResults');
    results.replaceChildren();
    status('Stadt wird gesucht …');
    try {
      const data = await getJson(apiUrl('/api/cities/search', { q: query, limit: '8' }), geoAbort.signal);
      if (sequence !== requestSequence) return;
      renderPlaces(data.places || [], results);
      status((data.places || []).length ? 'Wähle den passenden Ort aus.' : 'Keine Stadt gefunden.');
    } catch (error) {
      if (error.name === 'AbortError') return;
      status(error.message, 'error');
    }
  }

  async function selectPlace(place) {
    activePlace = place;
    const selectedCity = $('selectedCity');
    if (selectedCity) selectedCity.textContent = place.label;
    $('citySearchResults').replaceChildren();
    $('feedChoices').replaceChildren();
    status('Verkehrsunternehmen und öffentliche GTFS-Fahrpläne werden gesucht …');
    try {
      const data = await getJson(apiUrl('/api/feeds/search', {
        city: place.name, lat: String(place.lat), lon: String(place.lon), state: place.state || '', country_code: place.countryCode || ''
      }));
      const feeds = data.feeds || [];
      if (!feeds.length) {
        $('feedChoices').append(create('p', 'city-empty', 'Im Mobility-Database-Katalog wurde kein passender, öffentlich herunterladbarer Fahrplan gefunden. ' + (data.transitlandKeyConfigured ? '' : 'Transitland-Fallback ist optional und benötigt einen serverseitigen API-Schlüssel.')));
        status('Keine passende Datenquelle für ' + place.label + ' gefunden.', 'error');
        return;
      }
      status(feeds.length + ' mögliche Fahrplandatenquellen gefunden. Wähle den Betreiber, der zu deinem Zielgebiet passt.');
      feeds.forEach(feed => {
        const card = create('button', 'feed-choice');
        card.type = 'button';
        const line = create('span', 'feed-choice-top');
        line.append(create('strong', '', feed.name));
        line.append(create('small', '', feed.source || 'GTFS'));
        const details = create('span', 'feed-choice-detail', [feed.provider, feed.municipality, feed.subdivision, feed.official ? 'Offizielle Quelle' : '', feed.status].filter(Boolean).join(' · '));
        card.append(line, details);
        if (!feed.downloadable) {
          card.disabled = true;
          card.title = 'Diese Quelle erfordert eine Anmeldung oder ist nicht direkt verfügbar.';
          card.append(create('small', 'feed-disabled-note', 'Download nicht öffentlich verfügbar'));
        } else {
          card.addEventListener('click', () => chooseFeed(feed, place));
        }
        $('feedChoices').append(card);
      });
    } catch (error) {
      status('Feed-Suche fehlgeschlagen: ' + error.message, 'error');
    }
  }

  function chooseFeed(feed, place) {
    const base = apiBase();
    if (!base) { status('Cloudflare-Worker fehlt. Erst die Worker-Adresse speichern und testen.', 'error'); return; }
    const saved = { id: feed.id, name: feed.name, source: feed.source, provider: feed.provider, place, selectedAt: new Date().toISOString() };
    localStorage.setItem(STORAGE, JSON.stringify(saved));
    window.LJ_SELECTED_FEED = { ...saved, downloadUrl: base + '/api/feeds/' + encodeURIComponent(feed.id) + '/download' };
    $('feedChoice').value = 'custom';
    $('customFeedUrl').value = window.LJ_SELECTED_FEED.downloadUrl;
    $('customFeedWrap').classList.add('hidden');
    $('feedChoices').querySelectorAll('button').forEach(button => { button.disabled = true; });
    status('Ausgewählt: ' + feed.name + '. GTFS wird heruntergeladen, geprüft und importiert …');
    $('fetchFeed').disabled = false;
    $('fetchFeed').click();
  }

  function build() {
    const mount = $('citySearchMount');
    if (!mount || $('citySearchInput')) return;
    mount.append(create('label', 'city-search-label', 'Deine Stadt'));
    const inputWrap = create('div', 'city-input-wrap');
    const input = create('input');
    input.id = 'citySearchInput'; input.type = 'search'; input.placeholder = 'z. B. Winnipeg, Berlin, Toronto oder London';
    input.autocomplete = 'off'; input.enterKeyHint = 'search'; input.setAttribute('aria-label', 'Stadt suchen');
    inputWrap.append(input);
    const statusEl = create('p', 'city-search-status', 'Stadtnamen eingeben. Keine GTFS-URL und kein ZIP-Upload nötig.'); statusEl.id = 'citySearchStatus';
    const placeResults = create('div'); placeResults.id = 'citySearchResults'; placeResults.className = 'city-results';
    const selected = create('div', 'selected-city'); selected.append(create('span', 'eyebrow', 'AUSGEWÄHLTER ORT'), create('strong', '', 'Noch keine Stadt ausgewählt')); selected.querySelector('strong').id = 'selectedCity';
    const feeds = create('div'); feeds.id = 'feedChoices'; feeds.className = 'feed-choices';
    mount.append(inputWrap, statusEl, placeResults, selected, feeds);
    input.addEventListener('input', () => {
      const query = input.value.trim();
      clearTimeout(debounce);
      if (query.length < 2) { placeResults.replaceChildren(); status('Mindestens zwei Buchstaben eingeben.'); return; }
      debounce = setTimeout(() => searchCities(query), 350);
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        const first = placeResults.querySelector('button');
        if (first) { event.preventDefault(); first.click(); }
      }
      if (event.key === 'Escape') placeResults.replaceChildren();
    });
    if (window.LJ_SELECTED_FEED) {
      selected.querySelector('strong').textContent = window.LJ_SELECTED_FEED.place?.label || 'Zuletzt ausgewählter Ort';
      input.value = window.LJ_SELECTED_FEED.place?.label || '';
      status('Zuletzt gewählte Datenquelle: ' + window.LJ_SELECTED_FEED.name + '.');
    }
  }

  function addSetupInfo() {
    const input = $('proxyBase');
    if (!input) return;
    input.placeholder = 'https://linienjagd-api.<account>.workers.dev';
    input.autocapitalize = 'off'; input.spellcheck = false;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { build(); addSetupInfo(); }, { once: true });
  else { build(); addSetupInfo(); }
})();
