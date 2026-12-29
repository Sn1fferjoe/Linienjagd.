import JSZip from '../jszip.min.js'
import fs from 'node:fs'
import { ingest } from '../v3/gtfs.mjs'
import { solve } from '../v3/search.mjs'
const [file, stop = '20245', limit = 0, ms = 4000] = process.argv.slice(2)
const zip = await JSZip.loadAsync(fs.readFileSync(file))
const n = await ingest(zip, '2026-12-29', console.log)
console.log(n.meta, n.lines.length, n.stops.length)
const from = n.stopIDs.has(stop)
  ? stop
  : n.stops[[...n.boardable].find((i) => n.stops[i].name.includes(stop)) ?? [...n.boardable][0]].id
console.log('from', n.stops[n.stopIDs.get(from)])
const result = solve(n, {
  date: n.meta.date,
  from,
  start: 21600,
  duration: 64800,
  limit: +limit,
  speed: 4,
  buffer: 180,
  estimate: true,
  modes: file.includes('wp') ? ['bus'] : ['bus', 'rail', 'metro', 'tram', 'ferry'],
  ms: +ms,
})
console.log(
  result.candidates.map(({ coverage, total, meters, duration, transfers }) => ({
    coverage,
    total,
    meters,
    duration,
    transfers,
  })),
  result.ms,
  result.passes,
  process.resourceUsage().maxRSS,
)
