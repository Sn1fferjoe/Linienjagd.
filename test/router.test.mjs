import { test } from 'node:test'
import assert from 'node:assert/strict'
import JSZip from '../jszip.min.js'
import { ingest, serviceDays, clock } from '../v3/gtfs.mjs'
import { solve, verify } from '../v3/search.mjs'
import edge from '../dist/worker.mjs'
const date = '2026-12-29'
const input = {
  date,
  from: '1',
  start: 21600,
  duration: 69000,
  buffer: 180,
  speed: 4,
  limit: 400,
  ms: 500,
  modes: ['bus'],
}
const data = {
  agency: 'agency_name,agency_timezone\nWinnipeg Transit,America/Winnipeg',
  calendar:
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nwk,1,1,1,1,1,1,1,20261229,20261229',
  calendar_dates: 'service_id,date,exception_type\nother,20261230,1\nbad,20261229,2',
  stops:
    'stop_id,stop_name,stop_lat,stop_lon\n1,"Unicity, Hub",49.85,-97.12\n2,Portage,49.86,-97.12\n3,Main,49.87,-97.12\n4,Terminal,49.88,-97.12\n5,Across,49.8601,-97.12',
  routes: 'route_id,route_short_name,route_type\nA,BLUE,3\nB,22,3\nC,881,3\nD,102,3\nE,Metro,1\nF,14,3',
  trips: 'route_id,service_id,trip_id\nA,wk,a\nB,wk,b\nC,wk,c\nD,wk,d\nE,wk,e\nF,bad,f',
  stop_times:
    'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type,drop_off_type\na,1,1,06:00:00,06:00:00,0,0\na,2,2,06:05:00,06:05:00,0,0\nb,2,1,06:08:00,06:08:00,0,0\nb,3,2,06:10:00,06:10:00,0,0\nc,3,1,24:01:00,24:01:00,0,0\nc,4,2,24:05:00,24:05:00,0,0\nd,4,1,24:09:00,24:09:00,0,0\nd,1,2,24:12:00,24:12:00,0,0\ne,1,1,06:00:00,06:00:00,0,0\ne,4,2,06:04:00,06:04:00,0,0',
}
async function feed(replace = {}) {
  const zip = new JSZip()
  for (const [name, content] of Object.entries({ ...data, ...replace }))
    zip.file('inside/' + name + '.txt', content)
  return ingest(
    await JSZip.loadAsync(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })),
    date,
  )
}
const result = (n, o = {}) => solve(n, { ...input, ...o }).candidates[0]
test('dates, exceptions, malformed clock, extended hour', () => {
  const [prev, today, next] = serviceDays(
    date,
    [{ service_id: 'x', tuesday: '1', start_date: '20261010', end_date: '20270101' }],
    [
      { service_id: 'x', exception_type: '2', date: '20261229' },
      { service_id: 'y', exception_type: '1', date: '20261230' },
    ],
  )
  assert.equal(prev.set.size, 0)
  assert.equal(today.set.size, 0)
  assert.ok(next.set.has('y'))
  assert.equal(clock('25:30:00'), 91800)
  assert.equal(clock('15:60:00'), -1)
})
test('riding, distinct routes, sequence, valid times and replay', async () => {
  const n = await feed(),
    r = result(n)
  assert.equal(n.stops[0].name, 'Unicity, Hub')
  assert.equal(r.total, 3)
  assert.equal(r.coverage, 3)
  assert.equal(r.rides[2].arr, 86700)
  assert.equal(r.transfers, 2)
  assert.equal(r.rides[1].slack, 0)
  assert.deepEqual(
    r.rides.map((x) => x.coverage),
    [1, 2, 3],
  )
  assert.equal(result(n, { duration: 3600 }).coverage, 2)
  assert.equal(result(n, { modes: ['metro'] }).total, 1)
  assert.equal(result(n, { buffer: 181 }).coverage, 1)
  assert.equal(result(n, { excluded: ['B'] }).total, 2)
  assert.equal(result(n, { to: '3' }).coverage, 2)
  assert.throws(() => result(n, { date: '2026-12-30' }))
  assert.throws(() => result(n, { from: 'none' }))
  assert.throws(() => result(n, { excluded: ['B'], required: ['B'] }))
  assert.throws(() => result(n, { required: ['C'], duration: 3000 }))
  const leg = { run: n.runs[0], begin: 0, finish: 5 }
  assert.throws(() => verify(n, input, [{ ...leg, finish: 0 }]))
  assert.throws(() => verify(n, input, [{ ...leg, run: { ...leg.run, shift: 100 } }]))
  assert.throws(() => verify(n, input, [{ ...leg, finish: 500 }]))
  assert.throws(() => verify(n, input, [leg, leg]))
  assert.throws(() => verify(n, input, [leg, { ...leg, run: n.runs[2] }]))
})
test('additional service after midnight is indexed on its own date', async () => {
  const n = await feed({
    trips: data.trips.replace('C,wk,c', 'C,other,c'),
    stop_times: data.stop_times.replaceAll('24:0', '00:0'),
  })
  const r = result(n)
  assert.equal(r.rides[2].serviceDate, '20261230')
  assert.equal(r.rides[2].dep, 86460)
})
test('forbidden and slow transfers and pickup restrictions', async () => {
  for (const suffix of ['2,2,3,0', '2,2,2,181']) {
    const n = await feed({
      transfers: 'from_stop_id,to_stop_id,transfer_type,min_transfer_time\n' + suffix,
    })
    assert.equal(result(n).coverage, 1)
  }
  const n = await feed({ stop_times: data.stop_times.replace('06:08:00,0,0', '06:08:00,1,0') })
  assert.equal(result(n).coverage, 1)
})
test('published walks and estimated links have separate rules and include the buffer', async () => {
  const stop_times = data.stop_times.replace('b,2', 'b,5').replaceAll('06:08:00', '06:09:00')
  const n = await feed({ stop_times })
  assert.equal(result(n).coverage, 1)
  const r = result(n, { estimate: true })
  assert.ok(r.estimated && r.rides[1].walk.meters > 0)
  assert.equal(r.coverage, 3)
  const a = await feed({
    stop_times,
    pathways: 'from_stop_id,to_stop_id,is_bidirectional,length,traversal_time\n2,5,1,50,60',
  })
  assert.equal(result(a).rides[1].slack, 0)
  assert.equal(result(a, { limit: 49 }).coverage, 1)
  assert.equal(result(a, { speed: 1 }).coverage, 1)
})
test('bad trips cannot bridge nonexistent stops, duplicate sequences or negative time', async () => {
  for (const r of [
    data.stop_times.replace('b,3,2', 'b,3,1'),
    data.stop_times.replace('b,3,2', 'b,missing,2'),
    data.stop_times.replaceAll('06:10:00', '05:11:00'),
  ]) {
    const n = await feed({ stop_times: r })
    assert.equal(n.meta.skipped, 1)
    assert.equal(result(n).coverage, 1)
  }
})
test('headways without exact departures are excluded', async () => {
  const frequencies = 'trip_id,start_time,end_time,headway_secs,exact_times\nb,06:08:00,08:00:00,600,'
  assert.equal(result(await feed({ frequencies: frequencies + '0' })).coverage, 1)
  assert.equal(result(await feed({ frequencies: frequencies + '1' })).coverage, 3)
})
test('city directory ranks exact prefixes, handles missing data, serves no arbitrary upstream', async () => {
  const get = (p) => edge.fetch(new Request('https://example.org' + p), {})
  for (const [q, id] of [
    ['Winni', 'winnipeg'],
    ['Berli', 'vbb'],
    ['Oranienb', 'vbb'],
    ['Vancouver', '696'],
  ]) {
    const res = await get('/api/cities?q=' + q)
    const hit = await res.json()
    assert.equal(hit[0].providers[0].id, id)
    assert.ok(!JSON.stringify(hit).includes('https://'))
  }
  assert.deepEqual(await (await get('/api/cities?q=NoSuchTransitMarket')).json(), [])
  assert.equal((await get('/api/cities?q=x')).status, 400)
  assert.equal((await get('/api/feed/https://example.org')).status, 404)
  assert.equal((await get('/app.mjs')).status, 200)
  assert.equal((await get('/v3/legacy.mjs')).status, 404)
})
