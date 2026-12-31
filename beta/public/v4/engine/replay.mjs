// Adapted from Linienjagd 3.0 (9b3f62a). Keep the original as the E0 control.
import { STEP } from '../../v3/gtfs.mjs'
import { minimum } from './transfers.mjs'
import { options } from '../core/request.mjs'
import { prepare } from './index.mjs'
export function replay(n, o, links, legs) {
  let section = 0
  const check = (ok, reason) => {
    if (!ok) throw Object.assign(new Error(reason), { code: 'REPLAY', section })
  }
  const seen = new Set(o.completed),
    rides = []
  let pos = o.from,
    time = o.start,
    meters = 0,
    prior
  for (const leg of legs) {
    section++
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
    check(n.stops[a] && n.stops[b] && arr >= dep && arr <= o.end && run !== prior, 'Invalid time or stop.')
    check(arr-dep >= (o.minRide || 0), 'Ride too short.')
    check(!o.rest || dep >= o.rest[1] || arr <= o.rest[0], 'Ride overlaps break.')
    const walk = pos === a ? null : links.get(pos)?.get(a)
    check(pos === a || walk, 'Missing transfer link.')
    const buffer = prior ? minimum(n, prior, run, pos, a, o.buffer, walk?.seconds, o.rule) : 0
    const pause = o.rest && time <= o.rest[0] && dep >= o.rest[1] ? o.rest[1]-o.rest[0] : 0
    check(dep >= time + (walk?.seconds || 0) + buffer + pause, 'Impossible transfer.')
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
      tripStart: e[2] + shift - day.offset,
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
      pause, slack: dep - time - pause - (walk?.seconds || 0) - buffer,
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

// Resolve serialized identities against the actual schedule, never display names.
export function audit(n, input, result) {
  const o = options(n, input)
  const trips=new Map()
  for(const run of o.runs){
    const id=run.t.id
    if(!trips.has(id))trips.set(id,[])
    trips.get(id).push(run)
  }
  const legs = result.rides.map((r, i) => {
    const match = (trips.get(r.trip)||[]).filter(
      ({ t, day, shift }) =>
        t.id === r.trip &&
        day.key === r.serviceDate &&
        (r.tripStart == null || t.e[2] + shift - day.offset === r.tripStart),
    )
    if (match.length !== 1)
      throw Object.assign(new Error('Ambiguous or missing trip.'), { code: 'TRIP_ID', section: i + 1 })
    const run = match[0],
      e = run.t.e
    function slot(seq) {
      for (let k = 0; k < e.length; k += STEP) if (e[k + 4] === seq) return k
      return -1
    }
    return { run, begin: slot(r.sequence[0]), finish: slot(r.sequence[1]) }
  })
  const checked = replay(n, o, prepare(n, o).links, legs)
  for (const [i, r] of checked.rides.entries()) {
    const a = result.rides[i]
    if (
      ['arr', 'dep', 'route', 'coverage', 'slack', 'buffer'].some((k) => a[k] !== r[k]) ||
      a.from.id !== r.from.id ||
      a.to.id !== r.to.id ||
      a.walk?.meters !== r.walk?.meters ||
      a.walk?.seconds !== r.walk?.seconds ||
      a.walk?.kind !== r.walk?.kind ||
      a.stops.length !== r.stops.length ||
      a.stops.some((s, k) => s.id !== r.stops[k].id)
    )
      throw Object.assign(new Error('Changed ride.'), { code: 'RIDE', section: i + 1 })
  }
  if (
    ['coverage', 'total', 'meters', 'duration', 'transfers', 'estimated'].some(
      (k) => checked[k] !== result[k],
    )
  )
    throw Object.assign(new Error('Changed totals.'), { code: 'TOTAL' })
  return checked
}
