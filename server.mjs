import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.toml': 'text/plain; charset=utf-8'
};
const UPSTREAMS = {
  '/api/feed/winnipeg': { url: 'https://gtfs.winnipegtransit.com/google_transit.zip', type: 'application/zip' },
  '/api/feed/vbb': { url: 'https://unternehmen.vbb.de/gtfs', type: 'application/octet-stream' },
  '/api/rt/vbb': { url: 'https://production.gtfsrt.vbb.de/data', type: 'application/x-protobuf' }
};
const ALLOWED = new Set([
  '/index.html', '/app.js', '/app.css', '/logo.svg', '/linienjagd-worker.js',
  '/linienjagd-realtime.js', '/jszip.min.js'
]);

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });

  const upstream = UPSTREAMS[url.pathname];
  if (upstream) {
    try {
      const response = await fetch(upstream.url, {
        method: req.method, redirect: 'follow',
        headers: { Accept: '*/*', 'User-Agent': 'Linienjagd-local-test/3.0' },
        signal: AbortSignal.timeout(90000)
      });
      if (!response.ok) return send(res, 502, `Upstream returned HTTP ${response.status}`);
      const headers = {
        'Content-Type': response.headers.get('content-type') || upstream.type,
        'Cache-Control': url.pathname === '/api/rt/vbb' ? 'no-store' : 'public, max-age=180'
      };
      if (req.method === 'HEAD' || !response.body) return send(res, 200, '', headers);
      res.writeHead(200, headers);
      for await (const chunk of response.body) res.write(Buffer.from(chunk));
      return res.end();
    } catch (error) {
      return send(res, 502, `Feed proxy failed: ${error.message}`);
    }
  }

  let requested = url.pathname === '/' ? '/index.html' : url.pathname;
  const safe = normalize(requested).replace(/^([/\\]*\.\.[/\\])+/, '');
  if (!ALLOWED.has(safe)) return send(res, 404, 'Not found');
  try {
    const path = join(ROOT, safe.replace(/^[/\\]+/, ''));
    const info = await stat(path);
    if (!info.isFile()) return send(res, 404, 'Not found');
    const data = await readFile(path);
    return send(res, 200, req.method === 'HEAD' ? '' : data, {
      'Content-Type': MIME[extname(path)] || 'application/octet-stream',
      'Content-Length': String(data.length),
      'Cache-Control': safe.endsWith('.html') ? 'no-cache' : 'public, max-age=3600'
    });
  } catch {
    return send(res, 404, 'Not found');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Linienjagd 3.0 local test server: http://127.0.0.1:${PORT}`);
  console.log('Proxy allowlist: Winnipeg GTFS, VBB GTFS and VBB GTFS-Realtime only.');
});
