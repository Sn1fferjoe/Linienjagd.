import http from 'node:http'
import worker from '../dist/worker.mjs'
import { Readable } from 'node:stream'
http
  .createServer(async (req, res) => {
    try {
      const reply = await worker.fetch(
        new Request(new URL(req.url, 'http://127.0.0.1:8787'), { method: req.method }),
        {},
      )
      res.writeHead(reply.status, Object.fromEntries(reply.headers))
      if (reply.body)
        Readable.fromWeb(reply.body)
          .on('error', () => res.destroy())
          .pipe(res)
      else res.end()
    } catch (e) {
      console.warn(e.message)
      res.writeHead(500)
      res.end()
    }
  })
  .listen(8787, '127.0.0.1')
