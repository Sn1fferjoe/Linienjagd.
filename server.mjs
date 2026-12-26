import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 8787);

// Fixed upstream allow-list: this is deliberately not an open URL proxy.
const UPSTREAMS = {
  '/api/feed/winnipeg': 'https://gtfs.winnipegtransit.com/google_transit.zip',
  '/api/feed/vbb': 'https://unternehmen.vbb.de/gtfs',
  '/api/rt/vbb': 'https://production.gtfsrt.vbb.de/data'
};
const MIME = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8', '.md':'text/markdown; charset=utf-8',
  '.zip':'application/zip', '.json':'application/json; charset=utf-8'
};

function send(res, status, text, type='text/plain; charset=utf-8') {
  res.writeHead(status, {'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(text);
}

const server = http.createServer(async (req,res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res,405,'Method not allowed');
  const pathname = new URL(req.url,'http://localhost').pathname;
  if (pathname === '/health') return send(res,200,'Linienjagd proxy online\n');

  const upstream = UPSTREAMS[pathname];
  if (upstream) {
    try {
      const response = await fetch(upstream, {
        method:'GET', redirect:'follow', signal:AbortSignal.timeout(90000),
        headers:{'User-Agent':'Linienjagd/2.0 (personal GTFS route-planning tool)','Accept':'application/zip, application/octet-stream, application/x-protobuf, */*'}
      });
      if (!response.ok) return send(res,response.status,`Upstream returned HTTP ${response.status} ${response.statusText}`);
      const headers = {
        'Content-Type': response.headers.get('content-type') || (pathname.includes('/rt/')?'application/octet-stream':'application/zip'),
        'Cache-Control':'no-store', 'Access-Control-Allow-Origin':'*',
        'X-Content-Type-Options':'nosniff'
      };
      for (const name of ['etag','last-modified','content-disposition']) {
        const value=response.headers.get(name); if(value) headers[name]=value;
      }
      res.writeHead(200,headers);
      if (req.method === 'HEAD' || !response.body) return res.end();
      Readable.fromWeb(response.body).pipe(res);
    } catch (error) {
      if (!res.headersSent) send(res,502,`Proxy error: ${error.message}`);
      else res.destroy(error);
    }
    return;
  }

  let requested = pathname === '/' ? '/linienjagd.html' : pathname;
  const safe = normalize(requested).replace(/^([/\\]*\.\.[/\\])+/, '');
  const allowed = new Set([
    '/linienjagd.html','/linienjagd-worker.js','/linienjagd-realtime.js','/linienjagd-vendor/jszip.min.js',
    '/linienjagd-vendor/JSZIP-LICENSE.markdown','/README.md'
  ]);
  if (!allowed.has(safe)) return send(res,404,'Not found');
  try {
    const filePath=join(ROOT,safe.replace(/^[/\\]+/,''));
    const info=await stat(filePath);
    if (!info.isFile()) return send(res,404,'Not found');
    const body=await readFile(filePath);
    res.writeHead(200,{'Content-Type':MIME[extname(filePath)]||'application/octet-stream','Content-Length':body.length,'Cache-Control':safe.endsWith('.html')?'no-cache':'public, max-age=3600','X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:body);
  } catch { send(res,404,'Not found'); }
});

server.listen(PORT,'127.0.0.1',()=>{
  console.log(`Linienjagd läuft auf http://127.0.0.1:${PORT}`);
  console.log('Lokaler Proxy ist nur für die fest eingetragenen Winnipeg- und VBB-Endpunkte aktiv.');
});
