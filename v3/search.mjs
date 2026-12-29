import { distance, STEP } from './gtfs.mjs'

const unique = (a) => [...new Set(a)]
const bit = (i) => 1n << BigInt(i)
const check = (ok, what) => {
  if (!ok) throw Error(what)
}
function options(n, o) {
  check(o.date === n.meta.date, 'Reimport the selected date.')
  for (const [k, min, max] of [
    ['start', 0, 86399],
    ['duration', 60, 86400],
    ['speed', 1, 10],
    ['limit', 0, 1500],
    ['buffer', 0, 3600],
    ['ms', 50, 60000],
  ])
    check(Number.isFinite(o[k]) && o[k] >= min && o[k] <= max, 'Invalid setting for ' + k + '.')
  const from = n.stopIDs.get(o.from),
    to = o.to ? n.stopIDs.get(o.to) : null
  check(n.boardable.has(from), 'Select a starting stop with departures.')
  check(!o.to || n.served.has(to), 'Select an arrival stop from the list.')
  const end = o.start + o.duration,
    excluded = new Set(o.excluded),
    required = new Set(o.required)
  const allowed = n.lines.map((l) => o.modes.includes(l.mode) && !excluded.has(l.id))
  const active = new Set()
  // A route operating on the selected service date counts even when the user
  // misses its final trip. Add adjacent-day routes only inside the time window.
  for (const l of n.lines) if (l.today && allowed[l.index]) active.add(l.id)
  const runs = n.runs.filter((run) => {
    const { t, shift } = run,
      e = t.e
    if (!allowed[t.route.index] || e[2] + shift > end || e[e.length - 4] + shift < o.start) return false
    if (!t.route.today) {
      let can = false
      for (let i = 0; i < e.length; i += STEP) {
        if (can && e[i + 3] & 2 && e[i + 1] + shift <= end) {
          active.add(t.route.id)
          break
        }
        if (e[i + 3] & 1 && e[i + 2] + shift >= o.start) can = true
      }
    }
    return true
  })
  check(active.size, 'Select at least one eligible route.')
  for (const id of required)
    check(active.has(id), 'A required route is excluded or unavailable. Check modes and filters.')
  return { ...o, from, to, end, runs, active, required }
}
function walks(n, o) {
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
function minimum(n, prev, run, a, b, buffer) {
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
        r.type === 3 || r.type === 4 ? Infinity : Math.max(buffer, r.type === 2 ? r.min : 0)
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
function replay(n, o, links, legs) {
  const seen = new Set(),
    rides = []
  let pos = o.from,
    time = o.start,
    meters = 0,
    prior
  for (const leg of legs) {
    const { run, begin: i, finish: j } = leg,
      { t, day, shift } = run,
      e = t.e,
      a = e[i],
      b = e[j],
      dep = e[i + 2] + shift,
      arr = e[j + 1] + shift
    check(
      o.active.has(t.route.id) && day.set.has(t.service) && o.runs.includes(run),
      'Inactive or excluded trip.',
    )
    check(
      i >= 0 &&
        j < e.length &&
        i % STEP === 0 &&
        j % STEP === 0 &&
        j > i &&
        a !== b &&
        e[i + 3] & 1 &&
        e[j + 3] & 2,
      'Invalid stop sequence.',
    )
    check(
      n.stops[a] && n.stops[b] && arr >= dep && arr <= o.end && run !== prior,
      'Invalid time or stop.',
    )
    const walk = pos === a ? null : links.get(pos)?.get(a)
    check(pos === a || walk, 'Missing transfer link.')
    const buffer = prior ? minimum(n, prior, run, pos, a, o.buffer) : 0
    check(dep >= time + (walk?.seconds || 0) + buffer, 'Impossible transfer.')
    meters += walk?.meters || 0
    seen.add(t.route.id)
    const stops = []
    for (let k = i; k <= j; k += STEP) {
      check(n.stops[e[k]] && (k === i || e[k + 4] > e[k - 1]), 'Invalid intermediate stop.')
      stops.push(n.stops[e[k]])
    }
    rides.push({
      line: t.route.name,
      route: t.route.id,
      mode: t.route.mode,
      trip: t.id,
      serviceDate: day.key,
      head: t.head,
      dep,
      arr,
      from: n.stops[a],
      to: n.stops[b],
      stops,
      shape: t.shape,
      coverage: seen.size,
      buffer,
      slack: dep - time - (walk?.seconds || 0) - buffer,
      walk: walk ? { ...walk, from: n.stops[pos], to: n.stops[a] } : null,
      approximate: !!((e[i + 3] | e[j + 3]) & 4),
      sequence: [e[i + 4], e[j + 4]],
    })
    time = arr
    pos = b
    prior = run
  }
  check(rides.length && (o.to == null || pos === o.to), 'No ride to the requested endpoint.')
  check(
    [...o.required].every((id) => seen.has(id)),
    'Missing a required route.',
  )
  const missing = n.lines.filter((l) => o.active.has(l.id) && !seen.has(l.id)).map((l) => l.name)
  return {
    rides,
    coverage: seen.size,
    total: o.active.size,
    missing,
    meters,
    duration: time - o.start,
    transfers: rides.length - 1,
    estimated: rides.some((r) => r.walk?.kind === 'estimate'),
    approximate: rides.some((r) => r.approximate),
    optimality: 'heuristic',
  }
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
        mask: 0n,
        score: 0,
        count: 0,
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
        if (!labels) continue
        const seat = (onboard[idx] ??= [])
        for (const v of labels) {
          if (
            v.time > dep ||
            v.run === run ||
            (v.run && v.time + minimum(n, v.run, run, v.stop, stop, o.buffer) > dep)
          )
            continue
          const fresh = !(v.mask & flag),
            score = v.score + (fresh ? weights[id] : 0)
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
          if (s.begin >= j || s.stop === stop || s.time > arr) continue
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
