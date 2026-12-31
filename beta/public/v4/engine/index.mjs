// Adapted from Linienjagd 3.0 (9b3f62a). Keep the original as the E0 control.
import { STEP } from '../../v3/gtfs.mjs'
import { walks } from './transfers.mjs'
// Counting sort by local service second. Two integers per event, no edge objects.
// Even slots are arrivals, odd slots are boardings. Dwell is never lost.
function index(o) {
  const counts = new Uint32Array((o.end - o.start + 1) * 2),
    freq = new Map()
  function visit(put) {
    for (let i = 0; i < o.runs.length; i++) {
      const { t, shift } = o.runs[i],
        e = t.e
      if (!put) freq.set(t.route.index, 1 + (freq.get(t.route.index) || 0))
      for (let j = 0; j < e.length; j += STEP) {
        const a = e[j + 1] + shift - o.start,
          d = e[j + 2] + shift - o.start
        if (j && e[j + 3] & 2 && a >= 0 && a <= o.duration) put ? put(2 * a, i, j) : counts[2 * a]++
        if (j + STEP < e.length && e[j + 3] & 1 && d >= 0 && d < o.duration)
          put ? put(2 * d + 1, i, ~j) : counts[2 * d + 1]++
      }
    }
  }
  visit()
  let sum = 0
  for (let i = 0; i < counts.length; i++) {
    const c = counts[i]
    counts[i] = sum
    sum += c
  }
  const trips = new Uint32Array(sum),
    slots = new Int32Array(sum)
  visit((time, t, j) => {
    const i = counts[time]++
    trips[i] = t
    slots[i] = j
  })
  return { trips, slots, freq, offsets: counts }
}

// One entry of each kind per imported schedule. Treat the underlying schedule
// as immutable; a live overlay must carry a new revision or a new network.
const cache = new WeakMap()
export function prepare(n, o) {
  const c = cache.get(n) || {}
  const indexKey = JSON.stringify([o.date, o.revision, o.start, o.duration, o.modes, o.excluded, o.blocked])
  const walkKey = JSON.stringify([o.revision, o.from, o.speed, o.limit, o.estimate])
  if (c.indexKey !== indexKey) {
    c.events = index(o)
    c.indexKey = indexKey
  }
  if (c.walkKey !== walkKey) {
    c.links = walks(n, o)
    c.walkKey = walkKey
  }
  cache.set(n, c)
  return { ...c.events, links: c.links }
}
