importScripts('/jszip.min.js')
const status = (message) => postMessage({ type: 'status', message })
const modules = Promise.all([import('/gtfs.mjs'), import('/search.mjs')])
let archive, network, source, downloaded
async function download(id, refresh) {
  const link = '/api/feed/' + encodeURIComponent(id)
  let cache
  try {
    cache = await caches.open('linienjagd-schedules-v3')
    const hit = !refresh && (await cache.match(link))
    if (hit && Date.now() - Number(hit.headers.get('x-saved')) < 1800000) {
      downloaded = Number(hit.headers.get('x-saved'))
      status('Opening cached schedule')
      return await hit.arrayBuffer()
    }
  } catch {}
  status('Contacting the transit operator')
  const res = await fetch(link, { cache: refresh ? 'reload' : 'default' })
  if (!res.ok)
    throw Error((await res.json().catch(() => null))?.error || 'Schedule request failed. Try again.')
  const reader = res.body.getReader(),
    chunks = []
  let n = 0,
    last = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    n += value.byteLength
    if (n > 160e6) {
      await reader.cancel()
      throw Error('This feed exceeds 160 MB. Try a smaller schedule.')
    }
    chunks.push(value)
    if (performance.now() - last > 180) {
      last = performance.now()
      status('Downloading · ' + (n / 1e6).toFixed(1) + ' MB')
    }
  }
  const blob = new Blob(chunks)
  if ((await blob.slice(0, 2).text()) !== 'PK')
    throw Error('The operator returned an invalid ZIP. Try a different source.')
  downloaded = Date.now()
  if (cache && n < 90e6)
    try {
      const keys = await cache.keys()
      for (const k of keys.slice(0, -1)) await cache.delete(k)
      await cache.put(link, new Response(blob, { headers: { 'x-saved': downloaded } }))
    } catch {}
  return blob.arrayBuffer()
}
async function geometry(csv, candidates) {
  const shapes = new Map()
  for (const c of candidates) for (const r of c.rides) if (r.shape) shapes.set(r.shape, [])
  if (!shapes.size) return
  status('Matching route shapes')
  let count = 0
  await csv(
    archive,
    'shapes',
    (r, k) => {
      const list = shapes.get(r[k.shape_id]),
        lat = +r[k.shape_pt_lat],
        lon = +r[k.shape_pt_lon]
      if (++count > 800000) throw Error('Shape limit')
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) list.push([lat, lon, +r[k.shape_pt_sequence]])
    },
    false,
    { key: 'shape_id', ids: shapes, raw: true },
  )
  for (const a of shapes.values()) a.sort((x, y) => x[2] - y[2])
  for (const c of candidates)
    for (const r of c.rides) {
      const points = shapes.get(r.shape)
      if (!points?.length) continue
      const nearest = (s, start) => {
        let best = -1,
          d = 0.002 ** 2
        for (let k = start; k < points.length; k++) {
          const m = (points[k][0] - s.lat) ** 2 + (points[k][1] - s.lon) ** 2
          if (m < d) {
            d = m
            best = k
          }
        }
        return best
      }
      const i = nearest(r.from, 0),
        j = nearest(r.to, i + 1)
      if (i < 0 || j <= i) continue
      const path = points.slice(i, j + 1)
      // Reject a loop mismatch instead of drawing the wrong portion of a shape.
      let pos = 0,
        valid = true
      for (const s of r.stops) {
        while (
          pos < path.length &&
          (path[pos][0] - s.lat) ** 2 + (path[pos][1] - s.lon) ** 2 > 0.002 ** 2
        )
          pos++
        if (pos === path.length) {
          valid = false
          break
        }
      }
      if (valid && path.length <= 15000) r.path = path.map(([lat, lon]) => [lat, lon])
    }
}
onmessage = async ({ data: m }) => {
  try {
    const [{ ingest, csv }, { solve }] = await modules
    if (m.type === 'load') {
      network = null
      if (!archive || source !== m.id || m.refresh || m.file) {
        archive = null
        if (m.file?.size > 160e6) throw Error('Choose a file smaller than 160 MB.')
        if (m.file) downloaded = null
        const data = m.file ? await m.file.arrayBuffer() : await download(m.id, m.refresh)
        status('Opening the schedule')
        archive = await JSZip.loadAsync(data)
        source = m.id
      }
      network = await ingest(archive, m.date, status)
      const stops = [...network.served].map((i) => {
        const s = network.stops[i]
        return {
          id: s.id,
          name: s.name,
          lat: s.lat,
          lon: s.lon,
          code: s.code,
          board: network.boardable.has(i),
        }
      })
      postMessage({
        type: 'ready',
        meta: { ...network.meta, downloaded },
        stops,
        lines: network.lines.filter((l) => l.today),
      })
    } else if (m.type === 'plan') {
      const result = solve(network, m.options, status)
      try {
        await geometry(csv, result.candidates)
      } catch {
        result.shapeError = true
      }
      postMessage({ type: 'result', result })
    }
  } catch (e) {
    postMessage({ type: 'error', message: e.message || 'Cannot read this schedule.' })
  }
}
