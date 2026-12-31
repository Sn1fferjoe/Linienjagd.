import { csv } from '../../v3/gtfs.mjs'
// Shape matching adapted from v3/thread.js. Draw only verified slices.
export async function geometry(archive, itinerary, signal) {
  const candidates = [itinerary]

  const shapes = new Map()
  for (const c of candidates) for (const r of c.rides) if (r.shape) shapes.set(r.shape, [])
  if (!shapes.size) return []

  let count = 0
  await csv(
    archive,
    'shapes',
    (r, k) => {
      if (signal.aborted) throw Error('Cancelled')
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
        while (pos < path.length && (path[pos][0] - s.lat) ** 2 + (path[pos][1] - s.lon) ** 2 > 0.002 ** 2)
          pos++
        if (pos === path.length) {
          valid = false
          break
        }
      }
      if (valid && path.length <= 15000) r.path = path.map(([lat, lon]) => [lat, lon])
    }

  return itinerary.rides.map((r) => r.path ?? null)
}
