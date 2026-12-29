import { solve as baseline } from '../../v3/search.mjs'
import { STEP } from '../../v3/gtfs.mjs'
import { options } from '../core/request.mjs'
import { prepare } from './index.mjs'
import { minimum } from './transfers.mjs'
import { rank as basicRank, retain } from './frontier.mjs'
import { chain, repairs } from './repair.mjs'
import { replay } from './replay.mjs'

const now = () => performance.now()
const pause = () =>
  globalThis.scheduler?.yield
    ? globalThis.scheduler.yield()
    : new Promise((resolve) => setTimeout(resolve, 0))
function setup(n, o) {
  const flags = n.lines.map((l) => 1n << BigInt(l.index))
  const last = n.lines.map(() => 0),
    active = new Set()
  let must = 0n
  for (const l of n.lines) {
    if (o.required.has(l.id)) must |= flags[l.index]
    if (o.active.has(l.id)) active.add(l.index)
  }
  for (const { t, shift } of o.runs) {
    for (let j = t.e.length - 2 * STEP; j >= 0; j -= STEP) {
      if (t.e[j + 3] & 1 && t.e[j + 2] + shift < o.end) {
        last[t.route.index] = Math.max(last[t.route.index], t.e[j + 2] + shift)
        break
      }
    }
  }
  return { flags, last, active, must }
}
export async function solve(n, input, settings = {}) {
  const start = now(),
    o = options(n, input)
  const rank = (a,b) => b.count-a.count || (o.goal==='walk' ? a.meters-b.meters : o.goal==='safe' ? a.risk-b.risk : o.goal==='balanced' ? (a.time-b.time)+(a.rides-b.rides)*240+(a.meters-b.meters)*1.2+(a.risk-b.risk)*180 : o.goal==='coverage' ? a.rides-b.rides : 0) || basicRank(a,b)
  const { strategy = 'E0', width:requestedWidth = 4, maxEvents, signal, onCandidate, onProgress } = settings
  if (!['E0', 'E1', 'E2'].includes(strategy) || ![2, 4, 8].includes(requestedWidth))
    throw Error('Unknown strategy or width')
  if (maxEvents != null && (!Number.isSafeInteger(maxEvents) || maxEvents < 1))
    throw Error('Invalid event budget')
  const stats = {
    strategy,
    width:requestedWidth,
    passes: 0,
    repairs: 0,
    scans: 0,
    duplicates: 0,
    pruned: 0,
    firstMs: null,
    replayMs: 0,
  }
  let best = null,
    result = null
  const output = (status) => ({
    status,
    candidates: result ? [result] : [],
    stats: { ...stats, elapsedMs: now() - start },
  })
  if (signal?.aborted) return output('cancelled')
  if (strategy === 'E0') {
    if (o.rule !== 'legacy' || maxEvents != null) throw Error('E0 requires the original rule and time budget')
    let base
    try {
      base = baseline(n, input, onProgress)
    } catch (err) {
      if (err.message.startsWith('No journey met')) return output('no-result')
      throw err
    }
    Object.assign(stats, {
      passes: base.passes,
      scans: base.scans,
      firstMs: now() - start,
      indexMs: null,
      replayMs: null,
    })
    result = base.candidates[0]
    onCandidate?.(result)
    return {
      ...output(result.coverage === result.total ? 'covered' : 'finished'),
      candidates: base.candidates,
    }
  }
  const { trips, slots, freq, links, offsets } = prepare(n, o)
  const { flags, last, active, must } = setup(n, o)
  const missed = flags.map(() => 0)
  const origin = {
    time: o.start,
    stop: o.from,
    mask: o.initial,
    count: o.completed.size,
    risk: 0,
    rides: 0,
    meters: 0,
    score: 0,
    run: null,
    walkSec: 0,
  }
  // The previous leg can include a prospective walk to the next boarding.
  // Reset the splice point to the actual alighting event before branching.
  function alighted(v){
    if(!v.walkSec)return v
    const step=links.get(v.stop)?.get(v.nextStop)
    if(!step)throw Error('Missing walking edge')
    return {...v,time:v.time-step.seconds,meters:v.meters-step.meters,walkSec:0}
  }
  let current=null
  const ready = now()
  stats.indexMs = ready - start
  const clock = () => (maxEvents == null ? now() - ready : stats.scans)
  const budget = maxEvents ?? o.ms
  let tick = ready,
    progress = ready
  const maxPasses = trips.length < 10000 ? 6 : 96
  async function scan(root, target, cut) {
    const pass = stats.passes++,
      width = settings.greedy && pass===0 ? 1 : requestedWidth,
      score = n.lines.map((l, i) => {
        const rarity = Math.min(1.2, 2 / Math.sqrt(freq.get(i) || 1))
        const early = Number(last[i] < o.end - 10800)
        const bias = pass % 4 === 1 ? 0 : (early + rarity) * (pass % 4 === 0 ? 1 : 0.5)
        return (
          (o.required.has(l.id) ? 1000 : 1) +
          bias +
          (i === target ? 25 : 0) +
          (pass > 1 ? missed[i] * 0.38 + Math.sin(i * 32.16 + pass * 93.2) * 0.17 : 0)
        )
      })
    const off = [],
      seats = []
    let top = null
    function leave(v) {
      if (!retain((off[v.stop] ??= []), v, width, n.rules.size > 0, stats)) return
      if (!links.size) return
      for (const w of links.get(v.stop)?.values() || []) {
        const list = (off[w.b] ??= [])
        if (list.length === width && list[width - 1].score > v.score) {
          stats.pruned++
          continue
        }
        retain(
          list,
          { ...v, time: v.time + w.seconds, meters: v.meters + w.meters, walkSec: w.seconds,nextStop:w.b },
          width,
          n.rules.size > 0,
          stats,
        )
      }
    }
    leave({ ...root, score: 0 })
    // offsets contains the exclusive end of each time bucket.
    const begin = root.run ? offsets[(root.time - o.start) * 2] : 0
    for (let k = begin; k < trips.length; k++) {
      if (maxEvents != null && stats.scans >= cut) break
      if ((k & 1023) === 0) {
        if (signal?.aborted || clock() >= cut) break
        if (now() - tick >= 30) {
          if (now() - progress > 250) {
            onProgress?.({ pass, scans: stats.scans })
            progress = now()
          }
          if (signal) {
            await pause()
            if (signal.aborted) break
          }
          tick = now()
        }
      }
      stats.scans++
      const idx = trips[k],
        run = o.runs[idx],
        { t, shift } = run,
        j = slots[k],
        id = t.route.index,
        flag = flags[id],
        e = t.e
      if (j < 0) {
        const i = ~j,
          stop = e[i],
          dep = e[i + 2] + shift,
          list = off[stop]
        if (!list) continue
        const seat = (seats[idx] ??= [])
        for (const v of list) {
          if (v.time > dep || v.run === run) continue
          if(o.rest && (dep >= o.rest[0] && dep < o.rest[1] ||
            (v.time-v.walkSec <= o.rest[0] && dep>=o.rest[1] && dep<v.time+(v.run?o.buffer:0)+o.rest[1]-o.rest[0]))) continue
          if (
            v.run &&
            v.time +
              (n.rules.size ? minimum(n, v.run, run, v.stop, stop, o.buffer, v.walkSec, o.rule) : o.buffer) >
              dep
          )
            continue
          const fresh = !(v.mask & flag),
            risk = v.run && dep-v.time-o.buffer<120 ? 1 : 0,
            s = v.score + (fresh ? score[id] : 0) + (o.hub && n.stops[stop].id===o.hub && v.run ? .18 : 0)
            - (o.goal==='safe'?risk*.18:o.goal==='walk'?v.walkSec*.001:o.goal==='balanced'?risk*.05+v.walkSec*.0003+.013:0)
          if (seat.length === width && seat[width - 1].score > s) {
            stats.pruned++
            continue
          }
          retain(
            seat,
            {
              run,
              begin: i,
              risk:v.risk+risk,
              prev: v,
              mask: v.mask | flag,
              score: s,
              count: v.count + Number(fresh),
              rides: v.rides + 1,
              time: dep,
              stop,
              meters: v.meters,
            },
            width,
            false,
            stats,
          )
        }
      } else {
        const seat = seats[idx]
        if (!seat) continue
        const stop = e[j],
          time = e[j + 1] + shift
        for (const s of seat) {
          if (s.begin >= j || s.stop === stop || time-s.time < (o.minRide||0) || (o.rest && s.time<o.rest[0] && time>o.rest[0])) continue
          const list = off[stop],
            goal = (o.to == null || stop === o.to) && (s.mask & must) === must
          if (
            list?.length === width &&
            list[width - 1].score > s.score &&
            (!goal || (top && s.count < top.count))
          ) {
            stats.pruned++
            continue
          }
          const v = {
            run,
            begin: s.begin,
            finish: j,
            risk:s.risk,
            prev: s.prev,
            mask: s.mask,
            score: s.score,
            count: s.count,
            rides: s.rides,
            time,
            stop,
            meters: s.meters,
            walkSec: 0,
          }
          if (goal && (!top || rank(v, top) < 0)) top = v
          leave(v)
        }
        if (j === e.length - STEP) seats[idx] = null
      }
    }
    if (!top || signal?.aborted) return
    for (const i of active) missed[i] = missed[i] * 0.75 + Number(!(top.mask & flags[i]))
    // Cool the acceptance threshold for exploring neighboring suffixes.
    const temperature=Math.max(.05,1-clock()/budget)
    const draw=(1+Math.sin((pass+1)*617.43))*.5
    if(!current || rank(top,current)<0 || draw<Math.exp((top.count-current.count-.1)/temperature)) current=top
    if (settings.onAlternative || !best || rank(top, best) < 0) {
      const t = now()
      const candidate = replay(n, o, links, chain(top))
      if (candidate.coverage !== top.count || candidate.meters !== top.meters)
        throw Error('Coverage mismatch')
      stats.replayMs += now() - t
      stats.firstMs ??= now() - start
      settings.onAlternative?.(candidate)
      if(best && rank(top,best)>=0) return
      best = top
      result = candidate
      onCandidate?.(candidate)
    }
  }
  const main = strategy === 'E2' ? Math.ceil(budget * 0.7) : budget
  while (clock() < main && stats.passes < maxPasses && !signal?.aborted && best?.count !== active.size) {
    await scan(origin, null, main)
  }
  if (strategy === 'E2' && !signal?.aborted && clock() < budget && best?.count !== active.size) {
    const jobs = repairs(current||best, flags, last, active)
    for (
      let i = 0;
      i < jobs.length && clock() < budget && !signal?.aborted && best?.count !== active.size;
      i++
    ) {
      stats.repairs++
      const { root, target } = jobs[i]
      const left = clock()
      await scan(alighted(root), target, Math.min(budget, left + Math.ceil((budget - left) / (jobs.length - i))))
    }
    while (clock() < budget && stats.passes < maxPasses && !signal?.aborted && best?.count !== active.size)
    {
      const neighbors=repairs(current||best,flags,last,active)
      const job=neighbors[stats.passes % Math.max(1,neighbors.length)]
      await scan(job?alighted(job.root):origin,job?.target??null,budget)
    }
  }
  return output(
    signal?.aborted
      ? 'cancelled'
      : !result
        ? 'no-result'
        : best.count === active.size
          ? 'covered'
          : clock() >= budget
            ? 'budget'
            : 'finished',
  )
}
