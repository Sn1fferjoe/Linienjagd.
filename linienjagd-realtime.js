/* Minimal GTFS-Realtime protobuf decoder for TripUpdates, VehiclePositions and ServiceAlerts. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LinienjagdRealtime = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';
  function readVarint(bytes,state) {
    let value=0n,shift=0n;
    while(state.offset<bytes.length) {
      const b=BigInt(bytes[state.offset++]);
      value|=(b&127n)<<shift;
      if(!(b&128n))return value;
      shift+=7n;
      if(shift>70n)throw new Error('Ungültiger Protobuf-Varint.');
    }
    throw new Error('Abgeschnittener Protobuf-Varint.');
  }
  function fields(bytes) {
    const state={offset:0},out=[];
    while(state.offset<bytes.length) {
      const key=Number(readVarint(bytes,state)),field=key>>>3,wire=key&7;
      if(!field)throw new Error('Ungültiges Protobuf-Feld.');
      let value;
      if(wire===0)value=readVarint(bytes,state);
      else if(wire===1) {
        if(state.offset+8>bytes.length)throw new Error('Abgeschnittenes Protobuf-Feld.');
        value=bytes.subarray(state.offset,state.offset+8);state.offset+=8;
      } else if(wire===2) {
        const len=Number(readVarint(bytes,state));
        if(state.offset+len>bytes.length)throw new Error('Abgeschnittenes Protobuf-Feld.');
        value=bytes.subarray(state.offset,state.offset+len);state.offset+=len;
      } else if(wire===5) {
        if(state.offset+4>bytes.length)throw new Error('Abgeschnittenes Protobuf-Feld.');
        value=bytes.subarray(state.offset,state.offset+4);state.offset+=4;
      } else throw new Error('Nicht unterstützter Protobuf-Wire-Type '+wire+'.');
      out.push({field,wire,value});
    }
    return out;
  }
  const first=(list,n)=>list.find(x=>x.field===n)?.value;
  const all=(list,n)=>list.filter(x=>x.field===n).map(x=>x.value);
  const num=v=>v==null?null:Number(v);
  const int32=v=>{
    if(v==null)return null;
    let n=BigInt(v)&0xffffffffn;
    if(n>=0x80000000n)n-=0x100000000n;
    return Number(n);
  };
  const text=v=>v?new TextDecoder().decode(v):'';
  const float32=v=>v?new DataView(v.buffer,v.byteOffset,4).getFloat32(0,true):null;
  function decodeEvent(bytes) {
    const f=fields(bytes);
    return {delay:int32(first(f,1)),time:num(first(f,2)),uncertainty:num(first(f,3))};
  }
  function decodeTripDescriptor(bytes) {
    const f=fields(bytes);
    return {trip_id:text(first(f,1)),start_time:text(first(f,2)),start_date:text(first(f,3)),
      schedule_relationship:num(first(f,4))??0,route_id:text(first(f,5)),direction_id:num(first(f,6))};
  }
  function decodeStopUpdate(bytes) {
    const f=fields(bytes),arrival=first(f,2),departure=first(f,3);
    return {stop_sequence:num(first(f,1))??0,arrival:arrival?decodeEvent(arrival):null,
      departure:departure?decodeEvent(departure):null,stop_id:text(first(f,4)),
      schedule_relationship:num(first(f,5))??0};
  }
  function decodeTranslation(bytes) { return text(first(fields(bytes),1)); }
  function decodeTranslated(bytes) { return all(fields(bytes),1).map(decodeTranslation).filter(Boolean).join(' / '); }
  function decodeTripUpdate(bytes) {
    const f=fields(bytes),trip=first(f,1);
    return {trip:trip?decodeTripDescriptor(trip):{},stop_time_update:all(f,2).map(decodeStopUpdate),delay:int32(first(f,5))};
  }
  function decodePosition(bytes) {
    const f=fields(bytes);
    return {latitude:float32(first(f,1)),longitude:float32(first(f,2)),bearing:float32(first(f,3)),
      odometer:first(f,4)?new DataView(first(f,4).buffer,first(f,4).byteOffset,8).getFloat64(0,true):null,
      speed:float32(first(f,5))};
  }
  function decodeVehicleDescriptor(bytes) {
    const f=fields(bytes);
    return {id:text(first(f,1)),label:text(first(f,2)),license_plate:text(first(f,3))};
  }
  function decodeVehiclePosition(bytes) {
    const f=fields(bytes),trip=first(f,1),position=first(f,2),vehicle=first(f,8);
    return {trip:trip?decodeTripDescriptor(trip):{},position:position?decodePosition(position):null,
      current_stop_sequence:num(first(f,3)),current_status:num(first(f,4)),timestamp:num(first(f,5)),
      stop_id:text(first(f,7)),vehicle:vehicle?decodeVehicleDescriptor(vehicle):{}};
  }
  function decodeEntity(bytes) {
    const f=fields(bytes),tripUpdate=first(f,3),vehicle=first(f,4),alert=first(f,5);
    return {id:text(first(f,1)),is_deleted:!!num(first(f,2)),
      trip_update:tripUpdate?decodeTripUpdate(tripUpdate):null,
      vehicle:vehicle?decodeVehiclePosition(vehicle):null,
      alert:alert?decodeAlert(alert):null};
  }
  function decodeAlert(bytes) {
    const f=fields(bytes),header=first(f,10),description=first(f,11),url=first(f,12);
    const informed=all(f,5).map(raw=>{
      const x=fields(raw),trip=first(x,4);
      return {agency_id:text(first(x,1)),route_id:text(first(x,2)),route_type:num(first(x,3)),
        trip:trip?decodeTripDescriptor(trip):null,stop_id:text(first(x,5)),direction_id:num(first(x,6))};
    });
    const periods=all(f,1).map(raw=>{const x=fields(raw);return {start:num(first(x,1)),end:num(first(x,2))};});
    return {active_period:periods,informed_entity:informed,cause:num(first(f,6)),effect:num(first(f,7)),
      url:url?decodeTranslated(url):'',header_text:header?decodeTranslated(header):'',description_text:description?decodeTranslated(description):''};
  }
  function decodeFeed(input) {
    const bytes=input instanceof Uint8Array?input:new Uint8Array(input),f=fields(bytes),headerBytes=first(f,1);
    const header=headerBytes?fields(headerBytes):[];
    return {header:{version:text(first(header,1)),incrementality:num(first(header,2))??0,timestamp:num(first(header,3))},
      entity:all(f,2).map(decodeEntity)};
  }
  return {decodeFeed};
});

/* City-only search flow: Photon place autocomplete -> the repository's public GTFS catalog -> the existing importer. */
(function() {
  if (typeof document === 'undefined') return;
  'use strict';

  const $ = id => document.getElementById(id);
  const CATALOG_URL = './feeds.json';
  const PHOTON_URL = 'https://photon.komoot.io/api/';
  const LAST_UPDATE_KEY = 'lj3-city-feed-updated-at';
  const LAST_ATTEMPT_KEY = 'lj3-city-feed-refresh-attempt';
  let catalogPromise = null;
  let catalogRows = null;
  let debounceTimer = null;
  let geoController = null;
  let geoSequence = 0;
  let activeCity = null;
  let activeFeed = null;
  let lastRefreshClick = 0;
  const queryCache = new Map();

  function normalize(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function status(message, kind) {
    const el = $('ljCityStatus');
    if (!el) return;
    el.textContent = message;
    el.className = 'lj-city-status' + (kind ? ' ' + kind : '');
  }

  function injectStyles() {
    if ($('lj-city-styles')) return;
    const style = document.createElement('style');
    style.id = 'lj-city-styles';
    style.textContent = `
      #ljCitySearch{position:relative;display:grid;gap:10px;margin:8px 0 18px;padding:18px;border:1px solid rgba(81,223,246,.18);border-radius:16px;background:rgba(7,22,37,.62)}
      #ljCitySearch .lj-city-label{font-size:.9rem;font-weight:700;color:var(--ink,#eff7ff)}
      #ljCitySearch .lj-city-input-wrap{position:relative}
      #ljCitySearch input{display:block;width:100%;min-height:54px;padding:14px 16px 14px 46px;border:1px solid rgba(81,223,246,.3);border-radius:13px;background:rgba(4,15,28,.9);color:var(--ink,#eff7ff);font:inherit;font-size:16px;outline:none}
      #ljCitySearch input:focus{border-color:var(--cyan,#51dff6);box-shadow:0 0 0 3px rgba(81,223,246,.12)}
      #ljCitySearch input::placeholder{color:#7890a8}
      #ljCitySearch .lj-city-icon{position:absolute;left:15px;top:50%;transform:translateY(-52%);font-size:1.45rem;color:var(--cyan,#51dff6);pointer-events:none}
      #ljCitySuggestions{position:absolute;z-index:50;left:18px;right:18px;top:103px;max-height:280px;overflow:auto;padding:6px;border:1px solid rgba(81,223,246,.28);border-radius:13px;background:#0b1a2b;box-shadow:0 18px 42px rgba(0,0,0,.5)}
      .lj-city-suggestion{display:flex;flex-direction:column;gap:3px;width:100%;padding:11px 12px;border:0;border-radius:9px;background:transparent;color:#eff7ff;text-align:left;cursor:pointer}
      .lj-city-suggestion:hover,.lj-city-suggestion:focus-visible{background:rgba(81,223,246,.1);outline:none}
      .lj-city-suggestion strong{font-size:.92rem}.lj-city-suggestion small{font-size:.78rem;color:#8ea5bc}
      .lj-city-status{margin:0;color:#8ea5bc;font-size:.84rem;line-height:1.5}.lj-city-status.error{color:#ffb86b}
      #ljCityFeeds{display:grid;gap:8px}
      .lj-city-feed{display:flex;flex-direction:column;gap:5px;width:100%;padding:13px 14px;border:1px solid rgba(81,223,246,.22);border-radius:12px;background:rgba(11,31,49,.82);color:#eff7ff;text-align:left;cursor:pointer}
      .lj-city-feed:hover,.lj-city-feed:focus-visible{border-color:#51dff6;background:rgba(81,223,246,.09);outline:none}
      .lj-city-feed strong{font-size:.9rem}.lj-city-feed small{color:#8ea5bc;font-size:.77rem;line-height:1.4}
      .lj-city-empty{margin:0;padding:12px;border:1px solid rgba(255,184,107,.2);border-radius:11px;background:rgba(255,184,107,.06);color:#a8b8c8;font-size:.83rem;line-height:1.5}
      .lj-city-attribution{margin:0;color:#7890a8;font-size:.7rem;line-height:1.45}
      #data .feed-grid.lj-city-hidden{display:none!important}
      #data .lj-city-advanced label{display:block;margin:8px 0}
      #data .lj-city-advanced{margin:10px 0 4px}
      #data .lj-city-advanced summary{cursor:pointer;color:#a8b8c8;font-size:.84rem}
      #data #fetchFeed:disabled{opacity:.45;cursor:not-allowed}
      @media(max-width:640px){#ljCitySuggestions{top:101px}#ljCitySearch{padding:14px}}
    `;
    document.head.append(style);
  }

  function createNode(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function buildUI() {
    const data = $('data');
    const grid = data?.querySelector('.feed-grid');
    const feedChoice = $('feedChoice');
    const fetchButton = $('fetchFeed');
    if (!data || !grid || !feedChoice || !fetchButton || !$('customFeedUrl')) return false;
    if ($('ljCitySearch')) return true;

    injectStyles();
    const panel = createNode('div');
    panel.id = 'ljCitySearch';

    const label = createNode('label', 'lj-city-label', 'Stadt oder Ort eingeben');
    label.htmlFor = 'ljCityInput';
    const inputWrap = createNode('div', 'lj-city-input-wrap');
    inputWrap.append(createNode('span', 'lj-city-icon', '⌕'));
    const input = document.createElement('input');
    input.id = 'ljCityInput';
    input.type = 'search';
    input.placeholder = 'Zum Beispiel Ora, Oranienburg, Winnipeg oder Berlin';
    input.autocomplete = 'off';
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', 'ljCitySuggestions');
    inputWrap.append(input);
    const suggestions = createNode('div');
    suggestions.id = 'ljCitySuggestions';
    suggestions.className = 'hidden';
    suggestions.setAttribute('role', 'listbox');
    const message = createNode('p', 'lj-city-status', 'Tippe mindestens zwei Buchstaben. Du brauchst keine GTFS-URL.');
    message.id = 'ljCityStatus';
    const feeds = createNode('div');
    feeds.id = 'ljCityFeeds';
    const attribution = createNode('p', 'lj-city-attribution', 'Ortsvorschläge: Photon / OpenStreetMap · Fahrplandaten: öffentlicher GTFS-Katalog des Projekts.');

    panel.append(label, inputWrap, suggestions, message, feeds, attribution);
    data.insertBefore(panel, grid);

    // Hide the old fixed provider selector and manual URL field. They are still
    // retained invisibly because the existing importer expects these elements.
    feedChoice.value = 'custom';
    feedChoice.classList.add('hidden');
    feedChoice.setAttribute('aria-hidden', 'true');
    grid.classList.add('lj-city-hidden');
    $('customFeedWrap')?.classList.add('hidden');

    fetchButton.disabled = true;
    fetchButton.textContent = '↻ Ausgewählten Fahrplan erneut laden';

    // Keep the Worker address and manual ZIP fallback in collapsed advanced settings.
    const advanced = document.createElement('details');
    advanced.className = 'advanced-note lj-city-advanced';
    const summary = createNode('summary', '', 'Erweiterte Einstellungen (normalerweise nicht nötig)');
    advanced.append(summary);
    const proxyLabel = $('proxyBase')?.closest('label');
    const saveProxy = $('saveProxy');
    const upload = $('file')?.closest('label');
    if (proxyLabel) advanced.append(proxyLabel);
    if (saveProxy) advanced.append(saveProxy);
    if (upload) advanced.append(upload);
    data.insertBefore(advanced, data.querySelector('#feedStatus'));

    const originalHelp = data.querySelector('.advanced-note:not(.lj-city-advanced)');
    if (originalHelp) {
      const p = createNode('p', '', 'Die Stadt wird über OpenStreetMap gesucht. Anschließend werden passende öffentliche GTFS-Datensätze gefunden und direkt in den vorhandenen Fahrplan-Importer geladen. Nicht jede Stadt stellt einen kompatiblen öffentlichen GTFS-Datensatz bereit.');
      originalHelp.prepend(p);
    }

    // Prevent the legacy startup routine from downloading Winnipeg by default.
    // The user must choose a city first.
    feedChoice.value = 'custom';
    return true;
  }

  async function loadCatalog() {
    if (catalogRows) return catalogRows;
    if (!catalogPromise) {
      catalogPromise = fetch(CATALOG_URL, { cache: 'force-cache' }).then(async response => {
        if (!response.ok) throw new Error('Der Fahrplankatalog konnte nicht geladen werden (HTTP ' + response.status + ').');
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new Error('Der Fahrplankatalog hat ein ungültiges Format.');
        catalogRows = rows.filter(row => Array.isArray(row) && /^\d+$/.test(String(row[0])) && row[1] && row[2]);
        return catalogRows;
      }).catch(error => {
        catalogPromise = null;
        throw error;
      });
    }
    return catalogPromise;
  }

  function makePlace(feature) {
    const p = feature?.properties || {};
    const name = p.city || p.name || p.locality || p.municipality || p.county || '';
    if (!name) return null;
    const state = p.state || p.region || p.province || '';
    const county = p.county || p.district || '';
    const country = p.country || '';
    const countryCode = String(p.countrycode || p.country_code || '').toUpperCase();
    const label = [...new Set([name, state, country].filter(Boolean))].join(', ');
    const coords = feature?.geometry?.coordinates || [];
    return {
      name, state, county, country, countryCode, label,
      lat: Number.isFinite(Number(coords[1])) ? Number(coords[1]) : null,
      lon: Number.isFinite(Number(coords[0])) ? Number(coords[0]) : null
    };
  }

  function geocodeRank(item, query) {
    const name = normalize(item.place.name);
    const needle = normalize(query);
    const prefix = name.startsWith(needle) ? 100 : name.includes(needle) ? 25 : 0;
    const type = normalize(item.type);
    const kind = type === 'city' ? 30 : type === 'town' ? 25 : type === 'village' ? 15 : 0;
    return prefix + kind;
  }

  function renderSuggestions(items) {
    const box = $('ljCitySuggestions');
    if (!box) return;
    box.replaceChildren();
    if (!items.length) {
      box.classList.add('hidden');
      return;
    }
    for (const item of items) {
      const button = createNode('button', 'lj-city-suggestion');
      button.type = 'button';
      button.setAttribute('role', 'option');
      const title = createNode('strong', '', item.place.name);
      const detail = createNode('small', '', [item.place.state, item.place.country].filter(Boolean).join(' · ') || 'Ort');
      button.append(title, detail);
      button.addEventListener('click', () => selectPlace(item.place));
      box.append(button);
    }
    box.classList.remove('hidden');
  }

  async function searchPlaces(query) {
    const key = normalize(query);
    if (queryCache.has(key)) {
      const cached = queryCache.get(key);
      renderSuggestions(cached);
      status(cached.length ? 'Wähle den richtigen Ort aus den Vorschlägen.' : 'Keine passenden Orte gefunden.');
      return;
    }
    if (geoController) geoController.abort();
    geoController = new AbortController();
    const seq = ++geoSequence;
    status('Suche nach Städten und Orten …');
    const params = new URLSearchParams({ q: query, limit: '12', lang: 'de' });
    try {
      const response = await fetch(PHOTON_URL + '?' + params.toString(), {
        headers: { Accept: 'application/geo+json, application/json' },
        signal: geoController.signal
      });
      if (!response.ok) throw new Error('Die Ortssuche antwortet mit HTTP ' + response.status + '.');
      const data = await response.json();
      if (seq !== geoSequence) return;
      const seen = new Set();
      const items = (Array.isArray(data.features) ? data.features : []).map(feature => {
        const place = makePlace(feature);
        return place ? { place, type: feature?.properties?.type || '' } : null;
      }).filter(item => {
        if (!item) return false;
        const key = [normalize(item.place.name), normalize(item.place.state), normalize(item.place.country)].join('|');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).sort((a, b) => geocodeRank(b, query) - geocodeRank(a, query)).slice(0, 9);
      queryCache.set(key, items);
      if (queryCache.size > 35) queryCache.delete(queryCache.keys().next().value);
      renderSuggestions(items);
      status(items.length ? 'Wähle den richtigen Ort aus den Vorschlägen.' : 'Keine passenden Orte gefunden. Schreib den Namen etwas vollständiger.');
    } catch (error) {
      if (error.name === 'AbortError') return;
      renderSuggestions([]);
      status('Die Online-Ortssuche ist gerade nicht erreichbar: ' + error.message, 'error');
    }
  }

  function countryCodeFromTitle(title) {
    const code = String(title).split('·')[0].split(',').pop().trim().toUpperCase();
    return /^[A-Z]{2}$/.test(code) ? code : '';
  }

  function matchCatalogRow(row, place) {
    const title = String(row[1] || '');
    const normalizedTitle = normalize(title);
    const cityName = normalize(place.name);
    const state = normalize(place.state);
    const county = normalize(place.county);
    const titleCountry = countryCodeFromTitle(title);
    if (place.countryCode && titleCountry && titleCountry !== place.countryCode) return null;

    const direct = cityName.length >= 3 && normalize(title.split('·')[0]).includes(cityName);
    const region = state.length >= 3 && normalizedTitle.includes(state);
    const district = county.length >= 3 && normalizedTitle.includes(county);
    let score = direct ? 220 : region ? 130 : district ? 105 : cityName.length >= 3 && normalizedTitle.includes(cityName) ? 60 : 0;
    if (!score) return null;
    if (place.countryCode && titleCountry === place.countryCode) score += 25;
    return { row, score, reason: direct ? 'Direkter Ortstreffer' : region ? 'Passender Datensatz für die Region ' + place.state : 'Passender Datensatz für den Landkreis ' + place.county };
  }

  async function findCatalogFeeds(place) {
    const rows = await loadCatalog();
    const best = new Map();
    for (const row of rows) {
      const title = String(row[1] || '');
      if (/\bflex\b|on[\s-]?demand|demand responsive|bedarfsverkehr/i.test(title)) continue;
      const match = matchCatalogRow(row, place);
      if (!match) continue;
      const key = normalize(title);
      const previous = best.get(key);
      if (!previous || Number(row[0]) > Number(previous.row[0])) best.set(key, match);
    }
    return [...best.values()].sort((a, b) => b.score - a.score || Number(b.row[0]) - Number(a.row[0])).slice(0, 8);
  }

  function getWorkerBase() {
    return String(localStorage.getItem('lj3-proxy-base') || $('proxyBase')?.value || window.LJ_PROXY || '').trim().replace(/\/+$/, '');
  }

  function makeFeedUrl(row) {
    const base = getWorkerBase();
    return base ? base + '/feed/catalog/' + String(row[0]) : String(row[2] || '');
  }

  function renderFeeds(matches, place) {
    const target = $('ljCityFeeds');
    target.replaceChildren();
    if (!matches.length) {
      status('Für ' + place.label + ' wurde kein passender öffentlicher GTFS-Datensatz gefunden.', 'error');
      const note = createNode('p', 'lj-city-empty', 'Dort kann es trotzdem Busse und Linien geben. In diesem Katalog wurde nur kein kompatibler, herunterladbarer GTFS-Fahrplan für den Ort oder seine Region gefunden.');
      target.append(note);
      return;
    }
    if (matches.length === 1) {
      status('Ein passender Fahrplandatensatz wurde gefunden. Der Download startet automatisch.');
      target.append(makeFeedButton(matches[0], place));
      chooseFeed(matches[0], place);
      return;
    }
    status(matches.length + ' passende Fahrplandatensätze gefunden. Wähle den richtigen Verkehrsverbund oder Betreiber.');
    for (const match of matches) target.append(makeFeedButton(match, place));
  }

  function makeFeedButton(match, place) {
    const button = createNode('button', 'lj-city-feed');
    button.type = 'button';
    const title = createNode('strong', '', String(match.row[1]));
    const detail = createNode('small', '', match.reason + ' · öffentlicher GTFS-Fahrplan');
    button.append(title, detail);
    button.addEventListener('click', () => chooseFeed(match, place));
    return button;
  }

  function chooseFeed(match, place) {
    const row = match.row;
    const feedUrl = makeFeedUrl(row);
    activeCity = place;
    activeFeed = { id: String(row[0]), name: String(row[1]), url: feedUrl, sourceUrl: String(row[3] || '') };
    localStorage.setItem('lj3-city-selected-city', JSON.stringify(place));
    localStorage.setItem('lj3-city-catalog-id', activeFeed.id);
    localStorage.setItem('lj3-city-catalog-name', activeFeed.name);

    const cityInput = $('ljCityInput');
    if (cityInput) cityInput.value = place.label;
    $('ljCitySuggestions')?.classList.add('hidden');
    $('customFeedUrl').value = feedUrl;
    $('feedChoice').value = 'custom';
    $('feedChoice').dispatchEvent(new Event('change', { bubbles: true }));

    const fetchButton = $('fetchFeed');
    status('Ausgewählt: ' + activeFeed.name + '. Fahrplandatei wird heruntergeladen und importiert …');
    // Enable it before click; the existing app.js handler disables it itself
    // while the asynchronous download/import is running.
    fetchButton.disabled = false;
    fetchButton.click();
  }

  async function selectPlace(place) {
    activeCity = place;
    const input = $('ljCityInput');
    if (input) input.value = place.label;
    $('ljCitySuggestions')?.classList.add('hidden');
    $('ljCityFeeds')?.replaceChildren();
    localStorage.setItem('lj3-city-selected-city', JSON.stringify(place));
    status('Suche öffentliche Fahrplandaten für ' + place.label + ' …');
    try {
      const matches = await findCatalogFeeds(place);
      renderFeeds(matches, place);
    } catch (error) {
      status(error.message || 'Fahrplandaten konnten nicht gesucht werden.', 'error');
    }
  }

  function restoreSavedSelection() {
    try {
      const savedPlace = localStorage.getItem('lj3-city-selected-city');
      if (savedPlace) {
        const place = JSON.parse(savedPlace);
        if (place?.label) {
          activeCity = place;
          if ($('ljCityInput')) $('ljCityInput').value = place.label;
          status('Zuletzt gewählte Stadt: ' + place.label + '. Du kannst direkt eine andere Stadt suchen.');
        }
      }
      const id = localStorage.getItem('lj3-city-catalog-id');
      const name = localStorage.getItem('lj3-city-catalog-name');
      if (id && name) {
        activeFeed = { id, name, url: getWorkerBase() ? getWorkerBase() + '/feed/catalog/' + id : '' };
        if ($('fetchFeed')) $('fetchFeed').disabled = false;
      }
    } catch {
      localStorage.removeItem('lj3-city-selected-city');
    }
  }

  function bindEvents() {
    const input = $('ljCityInput');
    if (!input) return;
    input.addEventListener('input', () => {
      const query = input.value.trim();
      $('ljCityFeeds')?.replaceChildren();
      if (query.length < 2) {
        $('ljCitySuggestions')?.classList.add('hidden');
        status('Gib mindestens zwei Buchstaben ein, zum Beispiel „Ora“ oder „Winnipeg“.');
        return;
      }
      clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => searchPlaces(query), 400);
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') $('ljCitySuggestions')?.classList.add('hidden');
      if (event.key === 'Enter') {
        const firstOption = $('ljCitySuggestions')?.querySelector('button');
        if (firstOption) { event.preventDefault(); firstOption.click(); }
      }
    });
  }

  function watchImportStatus() {
    const feedStatus = $('feedStatus');
    if (!feedStatus || !window.MutationObserver) return;
    const observer = new MutationObserver(() => {
      const message = feedStatus.textContent || '';
      if (/GTFS erfolgreich importiert/i.test(message)) {
        localStorage.setItem(LAST_UPDATE_KEY, String(Date.now()));
        status('Fahrplan für ' + (activeCity?.label || 'die ausgewählte Stadt') + ' ist geladen. Du kannst jetzt Linien filtern und die Tour berechnen.');
      } else if (feedStatus.classList.contains('error')) {
        const customUrl = $('customFeedUrl')?.value || '';
        if (customUrl.includes('/feed/catalog/') || activeFeed) {
          status('Download fehlgeschlagen. Prüfe unter „Erweiterte Einstellungen“, ob die Cloudflare-Worker-Adresse hinterlegt ist. Eine GTFS-URL musst du nicht eingeben.', 'error');
        }
      }
    });
    observer.observe(feedStatus, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }

  function maybeRefreshSelectedFeed() {
    const auto = $('autoUpdate');
    if (!auto?.checked || !activeFeed?.id || !$('fetchFeed') || $('fetchFeed').disabled) return;
    const updatedAt = Number(localStorage.getItem(LAST_UPDATE_KEY) || 0);
    if (!updatedAt || Date.now() - updatedAt < 12 * 60 * 60 * 1000) return;
    const attemptedAt = Number(localStorage.getItem(LAST_ATTEMPT_KEY) || 0);
    if (Date.now() - attemptedAt < 30 * 60 * 1000) return;
    const base = getWorkerBase();
    if (!base) return;
    localStorage.setItem(LAST_ATTEMPT_KEY, String(Date.now()));
    $('customFeedUrl').value = base + '/feed/catalog/' + activeFeed.id;
    $('feedChoice').value = 'custom';
    status('Der ausgewählte Fahrplan ist älter als 12 Stunden. Aktuelle Daten werden geladen …');
    $('fetchFeed').click();
  }

  function init() {
    if (!buildUI()) return;
    bindEvents();
    restoreSavedSelection();
    watchImportStatus();
    window.setInterval(maybeRefreshSelectedFeed, 5 * 60 * 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
