// This module is assembled with local static assets and the city catalogue at build time.
import legacy from './legacy.mjs'
export function serve(assets, cities, feeds) {
  const byId = new Map(feeds)
  const mime = {
    html: 'text/html; charset=utf-8',
    css: 'text/css',
    js: 'text/javascript',
    mjs: 'text/javascript',
    json: 'application/json',
    svg: 'image/svg+xml',
    md: 'text/plain',
  }
  const json = (obj, status = 200, cache = 'no-store') =>
    Response.json(obj, {
      status,
      headers: { 'cache-control': cache, 'x-content-type-options': 'nosniff' },
    })
  const security = {
    'content-security-policy':
      "default-src 'self'; script-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'referrer-policy': 'strict-origin-when-cross-origin',
    'x-content-type-options': 'nosniff',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  }
  return {
    async fetch(request, env) {
      const url = new URL(request.url),
        p = url.pathname
      if (!['HEAD', 'GET'].includes(request.method)) return json({ error: 'Use GET.' }, 405)
      if (p === '/health') return json({ version: '3.0', cities: cities.length, sources: byId.size })
      if (p === '/api/cities') {
        const query = (url.searchParams.get('q') || '').trim()
        if (query.length < 2 || query.length > 80)
          return json({ error: 'Type 2 to 80 characters.' }, 400)
        const q = fold(query)
        const hits = [],
          other = []
        for (const [key, name, providers] of cities) {
          if (!key.includes(q)) continue
          const items = key.startsWith(q) ? hits : other
          if (items.length < 10) items.push({ name, providers })
        }
        return json([...hits, ...other].slice(0, 10), 200, 'public, max-age=600')
      }
      if (p.startsWith('/api/feed/')) {
        const id = p.slice(10),
          list = byId.get(id)
        if (!list) return json({ error: 'Unknown schedule ID.' }, 404)
        for (const target of list) {
          try {
            const r = await fetch(target, {
              redirect: 'follow',
              signal: AbortSignal.timeout(75000),
              cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 1800, '400-599': 0 } },
            })
            if (!r.ok || r.headers.get('content-type')?.includes('text/html')) {
              await r.body?.cancel()
              continue
            }
            if (Number(r.headers.get('Content-Length')) > 160e6) {
              await r.body?.cancel()
              return json({ error: 'Schedule larger than 160 MB. Select a regional feed.' }, 413)
            }
            const headers = new Headers({
              'Content-Type': 'application/zip',
              'Cache-Control': 'public, max-age=900',
              'X-Content-Type-Options': 'nosniff',
              'Content-Disposition': 'attachment; filename=schedule.zip',
              'Content-Security-Policy': "default-src 'none'; sandbox",
            })
            for (const name of ['ETag', 'Last-Modified', 'Content-Length'])
              if (r.headers.has(name)) headers.set(name, r.headers.get(name))
            return new Response(request.method === 'HEAD' ? null : r.body, { headers })
          } catch {}
        }
        return json(
          {
            error:
              'The provider did not return a schedule. Retry later, choose another operator or import a ZIP.',
          },
          502,
        )
      }
      if (p === '/planer' || p === '/planer/')
        return Response.redirect(new URL('/' + url.search, url), 302)
      if (
        p === '/live' ||
        p === '/live/' ||
        p === '/classic' ||
        p.startsWith('/classic/') ||
        ['/api/routes', '/api/dep', '/api/near', '/api/find'].includes(p)
      ) {
        try {
          return await legacy.fetch(request, env)
        } catch {
          return json({ error: 'Service temporarily unavailable.' }, 502)
        }
      }
      const file = p === '/' ? 'index.html' : p.slice(1)
      if (!Object.hasOwn(assets, file)) return json({ error: 'Not found.' }, 404)
      return new Response(request.method === 'HEAD' ? null : assets[file], {
        headers: {
          ...security,
          'content-type': mime[file.split('.').pop()],
          'cache-control': file.endsWith('html') ? 'no-store' : 'public, max-age=0, must-revalidate',
        },
      })
    },
  }
}
export function fold(s) {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}
