/*
 * Linienjagd GTFS proxy
 * Fixed built-in routes plus numeric IDs from the public GTFS catalogue.
 * This is NOT an open URL proxy.
 */
const CATALOG_URL = 'https://raw.githubusercontent.com/Sn1fferjoe/Linienjagd./main/feeds.json';
const ROUTES = {
  '/feed/winnipeg': { url: 'https://gtfs.winnipegtransit.com/google_transit.zip', contentType: 'application/zip', edgeTtl: 1800, browserTtl: 300, name: 'Winnipeg Transit static GTFS' },
  '/feed/vbb': { url: 'https://unternehmen.vbb.de/gtfs', contentType: 'application/octet-stream', edgeTtl: 1800, browserTtl: 180, name: 'VBB static GTFS' },
  '/rt/vbb': { url: 'https://production.gtfsrt.vbb.de/data', contentType: 'application/x-protobuf', edgeTtl: 10, browserTtl: 0, name: 'VBB GTFS-Realtime' }
};

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
    'Access-Control-Expose-Headers': 'Content-Length, ETag, Last-Modified, CF-Cache-Status, X-LJ-Proxy'
  };
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }
  });
}

async function catalogRoute(id) {
  const response = await fetch(CATALOG_URL, {
    headers: { Accept: 'application/json' },
    cf: { cacheEverything: true, cacheTtl: 3600 }
  });
  if (!response.ok) throw new Error('GTFS-Katalog konnte nicht geladen werden (HTTP ' + response.status + ').');
  const entries = await response.json();
  const entry = Array.isArray(entries) ? entries.find(row => Array.isArray(row) && String(row[0]) === id) : null;
  if (!entry) return null;

  let source;
  try { source = new URL(String(entry[2] || '')); } catch { return null; }
  const allowedPath = source.pathname.startsWith('/storage/v1/b/mdb-latest/o/') && source.pathname.toLowerCase().endsWith('.zip');
  if (source.protocol !== 'https:' || source.hostname !== 'storage.googleapis.com' || !allowedPath || source.searchParams.get('alt') !== 'media') return null;

  return {
    url: source.href,
    contentType: 'application/zip',
    edgeTtl: 1800,
    browserTtl: 300,
    name: String(entry[1] || 'GTFS catalog feed'),
    fallback: String(entry[3] || '').startsWith('https://') ? entry[3] : ''
  };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ ok: false, error: 'Method not allowed' }, 405, { Allow: 'GET, HEAD, OPTIONS' });
    if (url.pathname === '/health') {
      return json({ ok: true, service: 'linienjagd-feed-proxy', routes: [...Object.keys(ROUTES), '/feed/catalog/:id'] });
    }

    let route = ROUTES[url.pathname];
    if (!route) {
      const match = /^\/feed\/catalog\/(\d{1,8})$/.exec(url.pathname);
      if (!match) return json({ ok: false, error: 'Unknown endpoint. Only fixed GTFS routes and catalogue IDs are available.' }, 404);
      try { route = await catalogRoute(match[1]); }
      catch (error) { return json({ ok: false, error: error.message }, 502); }
      if (!route) return json({ ok: false, error: 'No downloadable GTFS ZIP was found for this catalogue ID.' }, 404);
    }

    try {
      const get = target => fetch(target, {
        method: request.method,
        redirect: 'follow',
        signal: AbortSignal.timeout(60000),
        headers: { Accept: '*/*', 'User-Agent': 'Linienjagd-GTFS-Proxy/3.2' },
        cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': route.edgeTtl, '400-599': 0 } }
      }).catch(() => null);
      let upstream = await get(route.url);
      if (!upstream?.ok && route.fallback) upstream = await get(route.fallback);
      if (!upstream) return json({ ok: false, error: route.name + ': Quelle nicht erreichbar' }, 502);
      if (Number(upstream.headers.get('Content-Length')) > 400e6) return json({ ok: false, error: 'Fahrplan ist zu groß (über 400 MB).' }, 413);
      if (!upstream.ok) return json({ ok: false, error: route.name + ' returned HTTP ' + upstream.status }, 502);

      const headers = new Headers(corsHeaders());
      headers.set('Content-Type', route.contentType);
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
      headers.set('Cache-Control', route.browserTtl > 0 ? 'public, max-age=' + route.browserTtl : 'no-store');
      headers.set('X-LJ-Proxy', 'linienjagd-3.1');
      for (const name of ['ETag', 'Last-Modified', 'Content-Length']) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }
      return new Response(request.method === 'HEAD' ? null : upstream.body, { status: 200, headers });
    } catch (error) {
      return json({ ok: false, error: 'Upstream request failed' }, 502);
    }
  }
};
