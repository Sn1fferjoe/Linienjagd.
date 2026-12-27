/**
 * Linienjagd API gateway. This is a narrow gateway, NOT a generic CORS proxy.
 * Required Worker variable: BACKEND_URL (HTTPS URL of the Render API).
 * Optional: ALLOWED_ORIGINS (comma-separated frontend origins).
 * Optional D1 binding: DB (schema in ../db/schema.sql).
 */
const SERVICE = 'linienjagd-feed-proxy';
const CACHE_TTL = 1800;
const LEGACY_UPSTREAMS = Object.freeze({
  '/feed/winnipeg': { url: 'https://gtfs.winnipegtransit.com/google_transit.zip', type: 'application/zip', ttl: 1800 },
  '/feed/vbb': { url: 'https://unternehmen.vbb.de/gtfs', type: 'application/zip', ttl: 1800 },
  '/rt/vbb': { url: 'https://production.gtfsrt.vbb.de/data', type: 'application/x-protobuf', ttl: 10 }
});

function cors(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
  const permitted = !origin || allowed.length === 0 || allowed.includes(origin);
  const headers = new Headers({
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  });
  if (origin && permitted) headers.set('Access-Control-Allow-Origin', allowed.length ? origin : '*');
  if (!origin) headers.set('Access-Control-Allow-Origin', '*');
  if (!permitted) headers.set('X-LJ-Origin-Rejected', 'true');
  return { headers, permitted };
}

function json(data, status, headers = new Headers()) {
  const h = new Headers(headers);
  h.set('Content-Type', 'application/json; charset=utf-8');
  h.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(data), { status, headers: h });
}

function allowedPath(path) {
  if (path === '/api/cities/search' || path === '/api/feeds/search' || Object.hasOwn(LEGACY_UPSTREAMS, path)) return true;
  if (/^\/api\/feeds\/(?:mdb-\d+|tld-[A-Za-z0-9~-]{3,100})$/.test(path)) return true;
  if (/^\/api\/feeds\/(?:mdb-\d+|tld-[A-Za-z0-9~-]{3,100})\/download$/.test(path)) return true;
  return false;
}

function cacheKey(url) {
  const q = new URL(url);
  const params = [...q.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  return q.pathname + '?' + new URLSearchParams(params).toString();
}

async function d1Read(db, key) {
  if (!db) return null;
  try {
    const row = await db.prepare('SELECT response_json, cached_at FROM api_cache WHERE cache_key = ?').bind(key).first();
    if (!row || (Date.now() / 1000 - row.cached_at) > CACHE_TTL) return null;
    return row.response_json;
  } catch { return null; }
}

async function d1Write(db, key, body) {
  if (!db || body.length > 180000) return;
  try {
    await db.prepare('INSERT OR REPLACE INTO api_cache (cache_key, response_json, cached_at) VALUES (?, ?, ?)')
      .bind(key, body, Math.floor(Date.now() / 1000)).run();
  } catch { /* optional D1; frontend and catalog remain usable without it */ }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { headers: corsHeaders, permitted } = cors(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: permitted ? 204 : 403, headers: corsHeaders });
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ ok: false, error: 'Only GET and HEAD are supported.' }, 405, corsHeaders);
    if (!permitted) return json({ ok: false, error: 'Origin is not allowed.' }, 403, corsHeaders);

    if (url.pathname === '/health') {
      if (!env.BACKEND_URL) return json({ ok: false, service: SERVICE, backendConfigured: false, error: 'BACKEND_URL ist im Worker nicht konfiguriert.' }, 503, corsHeaders);
      let backendHealthUrl;
      try {
        const backend = new URL(env.BACKEND_URL);
        if (backend.protocol !== 'https:' || backend.username || backend.password) throw new Error('Ungültige Backend-URL.');
        backendHealthUrl = new URL('/health', backend.origin).toString();
      } catch {
        return json({ ok: false, service: SERVICE, backendConfigured: true, error: 'BACKEND_URL ist keine gültige öffentliche HTTPS-Adresse.' }, 500, corsHeaders);
      }
      const healthController = new AbortController();
      const healthTimer = setTimeout(() => healthController.abort('health-timeout'), 8000);
      try {
        const backendResponse = await fetch(backendHealthUrl, { headers: { Accept: 'application/json' }, signal: healthController.signal });
        const payload = backendResponse.ok ? await backendResponse.json() : null;
        if (!backendResponse.ok || payload?.ok !== true) {
          return json({ ok: false, service: SERVICE, backendConfigured: true, backendReachable: false, error: 'Das Python-Backend antwortet nicht erfolgreich.' }, 503, corsHeaders);
        }
        return json({ ok: true, service: SERVICE, gateway: 'cloudflare-workers', backendConfigured: true, backendReachable: true, databaseConfigured: Boolean(env.DB) }, 200, corsHeaders);
      } catch (error) {
        return json({ ok: false, service: SERVICE, backendConfigured: true, backendReachable: false, error: 'Das Python-Backend ist nicht erreichbar.', detail: String(error?.message || error) }, 503, corsHeaders);
      } finally { clearTimeout(healthTimer); }
    }
    if (!allowedPath(url.pathname)) return json({ ok: false, error: 'Unknown endpoint. This gateway only exposes the documented city and GTFS endpoints.' }, 404, corsHeaders);

    // Preserve the original built-in feeds and VBB realtime endpoint as fixed routes.
    const legacy = LEGACY_UPSTREAMS[url.pathname];
    if (legacy) {
      try {
        const upstream = await fetch(legacy.url, { method: request.method, headers: { Accept: legacy.type + ', application/octet-stream, */*' }, redirect: 'follow', cf: { cacheEverything: true, cacheTtl: legacy.ttl } });
        if (!upstream.ok) return json({ ok: false, error: `Upstream returned HTTP ${upstream.status}.` }, 502, corsHeaders);
        const h = new Headers(corsHeaders);
        h.set('Content-Type', upstream.headers.get('content-type') || legacy.type);
        h.set('Cache-Control', legacy.ttl > 0 ? `public, max-age=${legacy.ttl}` : 'no-store');
        h.set('X-LJ-Gateway', 'cloudflare-workers');
        return new Response(request.method === 'HEAD' ? null : upstream.body, { status: 200, headers: h });
      } catch (error) {
        return json({ ok: false, error: 'Fixed upstream is unavailable.', detail: String(error?.message || error) }, 502, corsHeaders);
      }
    }

    if (!env.BACKEND_URL) return json({ ok: false, error: 'Backend is not configured. Set BACKEND_URL in Worker settings.' }, 503, corsHeaders);

    let backend;
    try { backend = new URL(env.BACKEND_URL); } catch { return json({ ok: false, error: 'BACKEND_URL is invalid.' }, 500, corsHeaders); }
    if (backend.protocol !== 'https:' || backend.username || backend.password) return json({ ok: false, error: 'BACKEND_URL must be a public HTTPS URL.' }, 500, corsHeaders);

    const isDownload = url.pathname.endsWith('/download');
    const key = cacheKey(url);
    if (!isDownload && request.method === 'GET') {
      const cached = await d1Read(env.DB, key);
      if (cached) {
        const h = new Headers(corsHeaders);
        h.set('Content-Type', 'application/json; charset=utf-8');
        h.set('X-LJ-Cache', 'D1-HIT');
        h.set('Cache-Control', 'public, max-age=300');
        return new Response(cached, { status: 200, headers: h });
      }
    }

    const target = new URL(url.pathname + url.search, backend.origin);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort('upstream-timeout'), isDownload ? 95000 : 25000);
    try {
      const upstream = await fetch(target.toString(), {
        method: request.method,
        headers: {
          'Accept': isDownload ? 'application/zip, application/octet-stream' : 'application/json',
          ...(env.BACKEND_GATEWAY_TOKEN ? { 'X-LJ-Gateway-Token': env.BACKEND_GATEWAY_TOKEN } : {}),
          ...(request.headers.get('CF-Connecting-IP') ? { 'X-LJ-Client-IP': request.headers.get('CF-Connecting-IP') } : {})
        },
        redirect: 'manual',
        signal: controller.signal
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        return json({ ok: false, error: 'Backend redirects are not accepted by the gateway.' }, 502, corsHeaders);
      }
      const outHeaders = new Headers(corsHeaders);
      for (const h of ['content-type', 'content-length', 'content-disposition', 'cache-control', 'etag', 'last-modified', 'x-lj-source', 'x-lj-feed-name', 'x-lj-validated']) {
        const value = upstream.headers.get(h);
        if (value) outHeaders.set(h, value);
      }
      outHeaders.set('X-LJ-Gateway', 'cloudflare-workers');

      if (!isDownload && upstream.ok && request.method === 'GET') {
        const body = await upstream.text();
        await d1Write(env.DB, key, body);
        outHeaders.set('Content-Type', 'application/json; charset=utf-8');
        outHeaders.set('Cache-Control', 'public, max-age=300');
        outHeaders.set('X-LJ-Cache', 'MISS');
        return new Response(body, { status: upstream.status, headers: outHeaders });
      }
      return new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers: outHeaders });
    } catch (error) {
      const timedOut = controller.signal.aborted;
      return json({ ok: false, error: timedOut ? 'Backend request timed out.' : 'Backend is unavailable.', detail: String(error?.message || error) }, 502, corsHeaders);
    } finally {
      clearTimeout(timer);
    }
  }
};
