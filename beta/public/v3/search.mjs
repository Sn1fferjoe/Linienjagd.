import { distance, STEP } from './gtfs.mjs'

const unique = (a) => [...new Set(a)]
const bit = (i) => 1n << BigInt(i)
const check = (ok, what) => {
  if (!ok) throw Error(what)
}
import { options } from '../v4/core/request.mjs'
import { walks,minimum } from '../v4/engine/transfers.mjs'
import { replay } from '../v4/engine/replay.mjs'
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
  return { trips, slots, freq }
}
function better(a, b) {
  return b.count - a.count || a.time - b.time || a.rides - b.rides || a.meters - b.meters
}
function retain(list, v, width, plain = false) {
  let at = 0
  for (let i = 0; i < list.length; i++) {
    const x = list[i]
    if (x.mask === v.mask && (plain || (x.run === v.run && x.stop === v.stop))) {
      if (better(x, v) <= 0) return false
      list.splice(i--, 1)
      continue
    }
    if (x.score > v.score || (x.score === v.score && better(x, v) <= 0)) at++
  }
  if (at >= width) return false
  list.splice(at, 0, v)
  if (list.length > width) list.pop()
  return true
}
const chain = (l) => {
  const a = []
  for (; l?.run; l = l.prev) a.push(l)
  return a.reverse()
}
export function verify(n, opts, legs) {
  const o = options(n, opts)
  return replay(n, o, walks(n, o), legs)
}
export function solve(n, opts, progress = () => {}) {
  const started = performance.now(),
    o = options(n, opts)
  progress('Indexing departures')
  const links = walks(n, o),
    { trips, slots, freq } = index(o),
    deadline = performance.now() + o.ms
  const words = n.lines.map((l) => bit(l.index)),
    must = n.lines.reduce((m, l) => (o.required.has(l.id) ? m | words[l.index] : m), 0n)
  const lastTime = n.lines.map(() => 0)
  for (const { t, shift } of o.runs) {
    const i = t.route.index
    lastTime[i] = Math.max(lastTime[i], t.e[t.e.length - 4] + shift)
  }
  const missed = n.lines.map(() => 0),
    pool = []
  let passes = 0,
    last = 0,
    scans = 0
  // Seed medium networks with low-frequency and early-ending lines first.
  // Keep unweighted and missed-line passes independent of these seeds.
  const seeds = trips.length >= 10000 && trips.length < 1200000 ? 2 : 0
  do {
    const round = Math.max(0, passes - seeds)
    const width = [2, 4, 3, 6, 3, 5, 2, 5][(passes < seeds ? passes : round) % 8]
    const onboard = [],
      off = [],
      root = {
        time: o.start,
        stop: o.from,
        mask: o.initial,
        score: 0,
        count: o.completed.size,
        meters: 0,
        rides: 0,
        run: null,
      }
    const weights = n.lines.map(
      (l, i) =>
        (o.required.has(l.id) ? 1000 : 1) +
        (passes < seeds
          ? Number(lastTime[i] < o.end - 10800) +
            Math.min(1.2, 2 / Math.sqrt(freq.get(i) || 1)) +
            (passes ? Math.sin(i * 32.16 + passes * 93.2) * 0.16 : 0)
          : round
            ? (round % 3 === 1 ? 0 : missed[i] * 0.35) +
              Math.sin(i * 32.16 + round * 93.2) * 0.17 +
              (round % 3 === 2 ? 1 : 0.45) * (lastTime[i] < o.end - 10800) +
              Math.min(1.2, 2 / Math.sqrt(freq.get(i) || 1))
            : 0),
    )
    let best = null
    function leave(v) {
      const list = (off[v.stop] ??= [])
      if (!retain(list, v, width, !n.rules.size)) return
      if (links.size)
        for (const w of links.get(v.stop)?.values() || []) {
          const target = (off[w.b] ??= [])
          if (target.length === width && target[width - 1].score > v.score) continue
          retain(
            target,
            { ...v, time: v.time + w.seconds, meters: v.meters + w.meters },
            width,
            !n.rules.size,
          )
        }
    }
    leave(root)
    for (let k = 0; k < trips.length; k++) {
      if ((k & 8191) === 0 && performance.now() > deadline) break
      const idx = trips[k],
        run = o.runs[idx],
        { t, shift } = run,
        j = slots[k],
        id = t.route.index,
        flag = words[id],
        e = t.e
      scans++
      if (j < 0) {
        const i = ~j,
          stop = e[i],
          dep = e[i + 2] + shift,
          labels = off[stop]
        if (!labels || (o.rest && dep>=o.rest[0] && dep<o.rest[1])) continue
        const seat = (onboard[idx] ??= [])
        for (const v of labels) {
          if (
            v.time > dep || (o.rest && (v.run?v.run.t.e[v.finish+1]+v.run.shift:o.start)<=o.rest[0] && dep>=o.rest[1] && dep<v.time+(v.run?o.buffer:0)+o.rest[1]-o.rest[0]) ||
            v.run === run ||
            (v.run && v.time + minimum(n, v.run, run, v.stop, stop, o.buffer) > dep)
          )
            continue
          const fresh = !(v.mask & flag),
            score = v.score + (fresh ? weights[id] : 0) + (o.hub && n.stops[stop].id===o.hub && v.run ? .18 : 0)
          if (seat.length >= width && seat[width - 1].score >= score) continue
          const l = {
            run,
            begin: i,
            prev: v,
            mask: v.mask | flag,
            score,
            count: v.count + Number(fresh),
            rides: v.rides + 1,
            time: dep,
            stop,
            meters: v.meters,
          }
          // Keep one representative per coverage set on a vehicle.
          let covered = false
          for (const s of seat)
            if (s.mask === l.mask && s.rides <= l.rides && s.meters <= l.meters) {
              covered = true
              break
            }
          if (covered) continue
          retain(seat, l, width)
        }
      } else {
        const seat = onboard[idx]
        if (!seat) continue
        const stop = e[j],
          arr = e[j + 1] + shift
        for (const s of seat) {
          if (s.begin >= j || s.stop === stop || arr-s.time < (o.minRide||0) || (o.rest && s.time<o.rest[0] && arr>o.rest[0])) continue
          const previous = off[stop]
          if (
            previous?.length === width &&
            previous[width - 1].score > s.score &&
            best &&
            s.count < best.count
          )
            continue
          const v = {
            run,
            begin: s.begin,
            finish: j,
            prev: s.prev,
            mask: s.mask,
            score: s.score,
            count: s.count,
            rides: s.rides,
            time: arr,
            stop,
            meters: s.meters,
          }
          if (
            (o.to == null || o.to === stop) &&
            (v.mask & must) === must &&
            (!best || better(v, best) < 0)
          )
            best = v
          leave(v)
        }
        if (j === e.length - STEP) onboard[idx] = null
      }
      if ((k & 8191) === 0 && performance.now() - last > 350) {
        last = performance.now()
        progress('Searching pass ' + (passes + 1) + (best ? ' · ' + best.count + ' routes reached' : ''))
      }
    }
    passes++
    if (best) {
      const legs = chain(best),
        key = legs.map((v) => v.run.t.id + '@' + v.run.shift + '@' + v.begin + '-' + v.finish).join('/')
      if (!pool.some((p) => p.key === key)) {
        const result = replay(n, o, links, legs)
        check(result.coverage === best.count && result.meters === best.meters, 'Coverage check failed.')
        pool.push({ best, key, result })
        pool.sort((a, b) => better(a.best, b.best))
        pool.length = Math.min(3, pool.length)
      }
      if (passes > seeds)
        for (let i = 0; i < missed.length; i++)
          missed[i] = missed[i] * 0.75 + Number(!(best.mask & words[i]))
    }
  } while (
    performance.now() < deadline &&
    passes < (trips.length < 10000 ? 6 : 96) &&
    !(passes >= 3 && pool[0]?.best.count === o.active.size)
  )
  check(
    pool.length,
    'No journey met your constraints within the search budget. Try another start, more time or fewer required routes.',
  )
  return {
    candidates: pool.map((p) => p.result),
    passes,
    scans,
    ms: Math.round(performance.now() - started),
  }
}
