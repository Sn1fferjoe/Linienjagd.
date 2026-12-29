import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import JSZip from '../../public/jszip.min.js'
import { ingest } from '../../public/v3/gtfs.mjs'
import { audit } from '../../public/v4/engine/replay.mjs'
import { options } from '../../public/v4/core/request.mjs'
import { prepare } from '../../public/v4/engine/index.mjs'
import { solve } from '../../public/v4/engine/scan.mjs'
import { opts, rows, micro } from './fixtures/micro.mjs'
import { runner } from '../../public/v4/worker/runner.mjs'
const load = async (bytes) => ingest(await JSZip.loadAsync(bytes), opts.date)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lj-'))
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))
function oracle(bytes, options, itinerary) {
  const file = path.join(dir, 'micro.zip')
  fs.writeFileSync(file, bytes)
  return spawnSync('python3', ['test/v4/oracle.py', file], {
    input: JSON.stringify({ options, itinerary }),
    encoding: 'utf8',
  })
}
const change = (a, b) => ({ stop_times: rows.stop_times.replaceAll(a, b) })
const transfer = (type, sec) => ({
  transfers: 'from_stop_id,to_stop_id,transfer_type,min_transfer_time\nP,Q,' + type + ',' + sec,
})
for (const [label, extra, changes, goal] of [
  ['3 minutes', {}, {}, 3],
  ['5 minutes', { buffer: 300 }, {}, 2],
  ['one second too early', {}, change('09:12:00', '09:11:59'), 2],
  ['one second spare', {}, change('09:12:00', '09:12:01'), 3],
  ['blocked pickup', {}, change('09:06:00,0,0', '09:06:00,1,0'), 2],
  ['blocked dropoff', {}, change('09:09:00,0,0', '09:09:00,0,1'), 2],
  ['mandatory line missed', { buffer: 300, required: ['L2'] }, {}, 0],
  ['excluded', { excluded: ['L2'] }, {}, 2],
  ['cannot transfer', {}, { ...transfer(3, 0) }, 1],
  ['cannot walk', { limit: 0 }, {}, 1],
  ['must finish at R', { to: 'R' }, {}, 2],
  ['short horizon', { duration: 600 }, {}, 1],
  ['minimum plus walk', {}, transfer(2, 300), 2],
  ['minimum includes walk', { rule: 'inclusive' }, transfer(2, 300), 3],
  [
    'loop',
    {},
    { stop_times: rows.stop_times.replace('t1,P,2', 't1,S,2') + '\nt1,P,3,09:00:00,09:00:00,0,0' },
    3,
  ],
]) {
  test('oracle: ' + label, async () => {
    const bytes = await micro(changes),
      n = await load(bytes),
      o = { ...opts, ...extra }
    for (const strategy of extra.rule ? ['E1', 'E2'] : ['E0', 'E1', 'E2']) {
      const run = await solve(n, o, { strategy }),
        r = run.candidates[0]
      assert.equal(r?.coverage ?? 0, goal, strategy)
      if (r) audit(n, o, r)
      const py = oracle(bytes, o, r)
      assert.equal(py.status, 0, py.stderr)
      const expected = JSON.parse(py.stdout)
      assert.equal(expected.coverage, goal)
      if (r)
        assert.deepEqual(
          r.rides.map((x) => x.trip),
          expected.path,
        )
      if (label === '3 minutes')
        assert.deepEqual(
          r.rides.map((x) => x.slack),
          [0, 18, 0],
        )
    }
  })
}
test('changed connection rejected by both checkers', async () => {
  const bytes = await micro(),
    n = await load(bytes),
    r = (await solve(n, opts, { strategy: 'E1' })).candidates[0]
  const altered = await micro(change('09:12:00', '09:11:59')),
    bad = await load(altered)
  assert.throws(
    () => audit(bad, opts, r),
    (e) => e.code === 'TRIP_ID' && e.section === 3,
  )
  const moved = structuredClone(r)
  moved.rides[2].tripStart--
  moved.rides[2].dep--
  assert.throws(
    () => audit(bad, opts, moved),
    (e) => e.code === 'REPLAY' && e.section === 3,
  )
  assert.match(oracle(altered, opts, r).stderr, /section 3: connection/)
  r.rides[1].dep--
  assert.throws(
    () => audit(n, opts, r),
    (e) => e.code === 'RIDE' && e.section === 2,
  )
})
test('cache keys, strict stop and calendar', async () => {
  const n = await load(await micro())
  const prep = (x) => prepare(n, options(n, { ...opts, ...x }))
  assert.equal(prep({}).slots, prep({ buffer: 300 }).slots)
  assert.notEqual(prep({}).slots, prep({ revision: 1 }).slots)
  assert.notEqual(prep({}).links, prep({ speed: 3 }).links)
  assert.notEqual(prep({}).slots, prep({ excluded: ['L1'] }).slots)
  for (const bad of [
    { from: 'nowhere' },
    { date: '2026-12-30' },
    { buffer: 0.2 },
    { ms: 0 },
    { excluded: ['bogus'] },
  ])
    await assert.rejects(solve(n, { ...opts, ...bad }))
})
test('extended hours and exception for next service day', async () => {
  const n = await load(
    await micro({
      trips: rows.trips + '\nL2,EV,e',
      stop_times:
        rows.stop_times.replaceAll('08:55:00', '25:10:00').replaceAll('09:00:00', '25:11:00') +
        '\ne,P,1,01:14:00,01:14:00,0,0\ne,T,2,01:15:00,01:15:00,0,0',
    }),
  )
  const o = { ...opts, start: 23 * 3600, duration: 3 * 3600 }
  const r = (await solve(n, o, { strategy: 'E1' })).candidates[0]
  assert.deepEqual(
    r.rides.map((s) => s.serviceDate),
    ['20261229', '20261230'],
  )
  audit(n, o, r)
})
test('deterministic event budget and three widths', async () => {
  const n = await load(await micro())
  for (const strategy of ['E1', 'E2'])
    for (const width of [2, 4, 8]) {
      const s = () => solve(n, opts, { strategy, width, maxEvents: 1000 })
      assert.deepEqual((await s()).candidates, (await s()).candidates)
      assert.equal((await solve(n, opts, { strategy, width, maxEvents: 1 })).status, 'no-result')
    }
})
test('cancel retains last checked candidate', async () => {
  const n = await load(await micro()),
    control = new AbortController()
  const r = await solve(
    n,
    { ...opts, buffer: 300 },
    { strategy: 'E2', signal: control.signal, onCandidate: () => control.abort() },
  )
  assert.equal(r.status, 'cancelled')
  assert.equal(r.candidates[0].coverage, 2)
})
test('worker suppresses superseded load and emits before geometry', async () => {
  const list = [],
    receive = runner(
      (m) => list.push(m),
      (x) => JSZip.loadAsync(x),
    ),
    bytes = await micro()
  const message = { type: 'load', bytes, date: opts.date }
  await Promise.all([receive({ ...message, jobId: 1 }), receive({ ...message, jobId: 2 })])
  assert.deepEqual(
    list.map((x) => x.jobId),
    [2],
  )
  await receive({ type: 'run', options: opts, jobId: 3, shapes: true, settings: { strategy: 'E1' } })
  assert.deepEqual(
    list.slice(-3).map((m) => m.type),
    ['candidate', 'done', 'geometry'],
  )
  assert.equal(list.at(-1).candidateId, list.at(-3).candidateId)
})
