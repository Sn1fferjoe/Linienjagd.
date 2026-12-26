/*
 * Linienjagd GTFS proxy
 * Fixed upstream allowlist. This is deliberately NOT an open URL proxy.
 */
const ROUTES = {
  '/feed/winnipeg': {
    url: 'https://gtfs.winnipegtransit.com/google_transit.zip',
    contentType: 'application/zip',
    edgeTtl: 1800,
    browserTtl: 300,
    name: 'Winnipeg Transit static GTFS'
  },
  '/feed/vbb': {
    url: 'https://unternehmen.vbb.de/gtfs',
    contentType: 'application/octet-stream',
    edgeTtl: 1800,
    browserTtl: 180,
    name: 'VBB static GTFS'
  },
  '/rt/vbb': {
    url: 'https://production.gtfsrt.vbb.de/data',
    contentType: 'application/x-protobuf',
    edgeTtl: 10,
    browserTtl: 0,
    name: 'VBB GTFS-Realtime'
  }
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

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ ok: false, error: 'Method not allowed' }, 405, { Allow: 'GET, HEAD, OPTIONS' });
    if (url.pathname === '/health') return json({ ok: true, service: 'linienjagd-feed-proxy', routes: Object.keys(ROUTES) });

    const route = ROUTES[url.pathname];
    if (!route) return json({ ok: false, error: 'Unknown endpoint. Only fixed GTFS routes are available.' }, 404);

    try {
      const upstream = await fetch(route.url, {
        method: request.method,
        redirect: 'follow',
        headers: { Accept: '*/*', 'User-Agent': 'Linienjagd-GTFS-Proxy/3.0' },
        cf: { cacheEverything: true, cacheTtl: route.edgeTtl }
      });
      if (!upstream.ok) return json({ ok: false, error: `${route.name} returned HTTP ${upstream.status}` }, 502);

      const headers = new Headers(corsHeaders());
      headers.set('Content-Type', upstream.headers.get('Content-Type') || route.contentType);
      headers.set('Cache-Control', route.browserTtl > 0 ? `public, max-age=${route.browserTtl}` : 'no-store');
      headers.set('X-LJ-Proxy', 'linienjagd-3.0');
      const etag = upstream.headers.get('ETag');
      const modified = upstream.headers.get('Last-Modified');
      if (etag) headers.set('ETag', etag);
      if (modified) headers.set('Last-Modified', modified);
      const contentLength = upstream.headers.get('Content-Length');
      if (contentLength) headers.set('Content-Length', contentLength);

      return new Response(request.method === 'HEAD' ? null : upstream.body, { status: 200, headers });
    } catch (error) {
      return json({ ok: false, error: 'Upstream request failed', detail: String(error?.message || error) }, 502);
    }
  }
};
