import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fold } from './server.mjs'
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const assets = {},
  providers = new Map(),
  groups = new Map()
const region = new Intl.DisplayNames('en', { type: 'region' })
function add(place, id, label, urls) {
  const a = groups.get(place) || []
  a.push({ id, label })
  groups.set(place, a)
  providers.set(id, urls)
}
const wpg = 'https://gtfs.winnipegtransit.com/google_transit.zip',
  vbb = 'https://unternehmen.vbb.de/gtfs'
add('Winnipeg, Manitoba, Canada', 'winnipeg', 'Winnipeg Transit', [wpg])
for (const city of [
  'Berlin, Germany',
  'Oranienburg, Brandenburg, Germany',
  'Potsdam, Brandenburg, Germany',
])
  add(city, 'vbb', 'VBB · Berlin and Brandenburg', [vbb])
for (const [num, title, url, source] of JSON.parse(read('../feeds.json'))) {
  if (
    !Number.isInteger(num) ||
    !/^https:\/\/storage\.googleapis\.com\/storage\/v1\/b\/mdb-latest\/o\/[\w%.+-]+\.zip\?alt=media$/.test(
      url,
    )
  )
    continue
  const [place, agency] = title.trim().split(' · '),
    parts = place.split(', '),
    code = parts.pop()
  if (!parts.length || !agency || !/^[A-Z]{2}$/.test(code) || ['Berlin', 'Winnipeg'].includes(parts[0]))
    continue
  const full = parts.concat(region.of(code)).join(', ')
  const urls = [url]
  // Only pre-reviewed official agency hosts get a direct fallback.
  if (
    /^https:\/\/(gtfs-static\.translink\.ca|cdn\.mbta\.com|dev\.hsl\.fi|www\.transitchicago\.com|opendata\.toronto\.ca|ckan0\.cf\.opendata\.inter\.prod-toronto\.ca|data\.trilliumtransit\.com)\//.test(
      source,
    )
  )
    urls.unshift(source)
  add(full, String(num), agency.trim(), urls)
}
const cities = [...groups].map(([name, rows]) => {
  rows.sort(
    (a, b) =>
      Number(
        /TransLink Vancouver|MBTA|Toronto Transit Commission|Chicago Transit Authority/.test(b.label),
      ) -
      Number(
        /TransLink Vancouver|MBTA|Toronto Transit Commission|Chicago Transit Authority/.test(a.label),
      ),
  )
  for (const a of rows) if (rows.some((b) => a !== b && a.label === b.label)) a.label += ' · ' + a.id
  return [fold(name), name, rows]
})
for (const f of [
  'index.html',
  'app.css',
  'app.mjs',
  'map.mjs',
  'thread.js',
  'gtfs.mjs',
  'search.mjs',
  'logo.svg',
  'preview.json',
])
  assets[f] = read(f)
for (const f of ['leaflet.js', 'leaflet.css', 'jszip.min.js', 'THIRD_PARTY_NOTICES.md'])
  assets[f] = read('../' + f)
assets['app.css'] = assets['app.css'].replace('MANROPE_DATA', read('manrope.base64').trim())
assets['font.css'] = assets['app.css'].slice(0, assets['app.css'].indexOf(':root'))
// Render the form without waiting for another network round trip.
assets['index.html'] = assets['index.html']
  .replace(
    '<link rel="stylesheet" href="/leaflet.css" />',
    '<link rel="modulepreload" href="/map.mjs" /><link rel="preload" href="/preview.json" as="fetch" crossorigin="anonymous" />',
  )
  .replace(
    '<link rel="stylesheet" href="/app.css" />',
    () => '<style>' + assets['leaflet.css'] + '\n' + assets['app.css'] + '</style>',
  )
const code =
  read('legacy.mjs').replace('export default {', 'const legacy = {') +
  '\n' +
  read('server.mjs').replace("import legacy from './legacy.mjs'", '') +
  '\nexport default serve(' +
  [assets, cities, [...providers]].map((x) => JSON.stringify(x)).join(',') +
  ')\n'
mkdirSync('dist', { recursive: true })
writeFileSync('dist/worker.mjs', code)
console.log(
  'Built',
  cities.length,
  'places,',
  providers.size,
  'feeds,',
  Buffer.byteLength(code),
  'bytes',
)
