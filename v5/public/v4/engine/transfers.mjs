// Adapted from Linienjagd 3.0 (9b3f62a). Keep the original as the E0 control.
import { distance } from '../../v3/gtfs.mjs'
export function walks(n, o) {
  const links = new Map()
  let linkCount = 0
  const add = (e) => {
    if (e.meters > o.limit || !o.limit || !n.boardable.has(e.b)) return
    if (!links.has(e.a)) links.set(e.a, new Map())
    const m = links.get(e.a)
    if (m.has(e.b)) return
    if (++linkCount > 600000)
      throw Error('Too many walks for this device. Shorten the maximum walk or turn off estimates.')
    m.set(e.b, { ...e, seconds: Math.max(e.sec, Math.ceil((e.meters * 3.6) / o.speed)) })
  }
  for (const row of n.paths.values()) for (const e of row.values()) add(e)
  if (o.estimate && o.limit) {
    const grid = new Map(),
      cell = o.limit / 111195,
      lon = cell / Math.max(0.05, Math.cos((n.stops[o.from].lat * Math.PI) / 180))
    for (const a of n.served) {
      const s = n.stops[a],
        y = Math.floor(s.lat / cell),
        x = Math.floor(s.lon / lon)
      for (let i = y - 1; i <= y + 1; i++)
        for (let j = x - 1; j <= x + 1; j++)
          for (const b of grid.get(i + ',' + j) || []) {
            const meters = Math.ceil(distance(s, n.stops[b]) * 1.3)
            if (meters > o.limit) continue
            add({ a, b, meters, sec: 0, kind: 'estimate' })
            add({ a: b, b: a, meters, sec: 0, kind: 'estimate' })
          }
      const k = y + ',' + x
      if (!grid.has(k)) grid.set(k, [])
      grid.get(k).push(a)
    }
  }
  return links
}
export function minimum(n, prev, run, a, b, buffer, walk = 0, rule = 'legacy') {
  const f = prev.t,
    t = run.t
  let rank = -1,
    min = buffer
  const apply = (u, v, s) => {
    for (const r of n.rules.get(n.pair(u, v)) || []) {
      if (
        (r.ft && r.ft !== f.id) ||
        (r.tt && r.tt !== t.id) ||
        (r.fr && r.fr !== f.route.id) ||
        (r.tr && r.tr !== t.route.id)
      )
        continue
      const weight = 8 * (!!r.ft + !!r.tt) + 3 * (!!r.fr + !!r.tr) + s
      const seconds =
        r.type === 3 || r.type === 4
          ? Infinity
          : Math.max(buffer, r.type === 2 ? r.min - (rule === 'inclusive' ? walk : 0) : 0)
      if (weight > rank) {
        rank = weight
        min = seconds
      } else if (weight === rank) min = Math.max(min, seconds)
    }
  }
  if (n.rules.size) {
    const u = n.stops[a].parent,
      v = n.stops[b].parent
    apply(a, b, 2)
    if (u != null) apply(u, b, 1)
    if (v != null) apply(a, v, 1)
    if (u != null && v != null) apply(u, v, 0)
  }
  return min
}
