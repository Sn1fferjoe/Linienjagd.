// Adapted from Linienjagd 3.0 (9b3f62a). Keep the original as the E0 control.
import { STEP } from '../../v3/gtfs.mjs'
const check = (ok, what) => {
  if (!ok) throw Error(what)
}
export function options(n, input) {
  const o = { excluded: [], required: [], estimate: false, rule: 'legacy', revision: 0, ...input }
  for (const key of ['start', 'duration', 'buffer', 'limit', 'ms'])
    check(Number.isSafeInteger(o[key]), 'Invalid integer: ' + key)
  for (const k of ['modes', 'excluded', 'required'])
    check(Array.isArray(o[k]) && o[k].every((x) => typeof x === 'string' && x), 'Invalid list: ' + k)
  check(
    o.modes.length && ['legacy', 'inclusive'].includes(o.rule) && typeof o.estimate === 'boolean',
    'Invalid policy.',
  )
  check(
    o.excluded.every((id) => n.lines.some((l) => l.id === id)),
    'Unknown excluded line.',
  )
  check(typeof o.from === 'string' && (o.to == null || typeof o.to === 'string'), 'Invalid stop IDs.')
  check(Number.isSafeInteger(o.revision) && o.revision >= 0, 'Invalid time revision.')
  check(o.date === n.meta.date, 'Reimport the selected date.')
  for (const [k, min, max] of [
    ['start', 0, 259139],
    ['duration', 60, 172800],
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
  check(end <= 259200, 'Maximum time horizon exceeded.')
  const blocked = new Set(o.blocked || [])
  const allowed = n.lines.map((l) => o.modes.includes(l.mode) && !excluded.has(l.id))
  const active = new Set()
  // A route operating on the selected service date counts even when the user
  // misses its final trip. Add adjacent-day routes only inside the time window.
  for (const l of n.lines) if (l.today && allowed[l.index]) active.add(l.id)
  const runs = n.runs.filter((run) => {
    const { t, shift } = run,
      e = t.e
    if (blocked.has(run.day.key + '/' + t.id)) return false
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
  const completed = new Set((o.done||[]).filter(id => active.has(id)))
  const initial = n.lines.reduce((bits,l)=>completed.has(l.id)? bits|(1n<<BigInt(l.index)):bits,0n)
  return { ...o, from, to, end, runs, active, required, completed, initial }
}
