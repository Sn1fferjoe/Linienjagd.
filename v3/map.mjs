const $ = (id) => document.getElementById(id)
const LL = (s) => [s.lat, s.lon]
const yellow = '#ffd400'
const map = L.map('map', {
  preferCanvas: true,
  zoomControl: false,
  zoomSnap: 0.25,
  attributionControl: true,
  zoomAnimation: false,
  fadeAnimation: false,
  markerZoomAnimation: false,
  inertia: !matchMedia('(prefers-reduced-motion: reduce)').matches,
  minZoom: 2,
  maxZoom: 19,
})
map.attributionControl.setPrefix(false)
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  maxZoom: 19,
  keepBuffer: 1,
  updateWhenIdle: true,
}).addTo(map)
let current,
  epoch = 0,
  focus = null,
  redraw
const layer = L.layerGroup().addTo(map),
  highlight = L.layerGroup().addTo(map)
function fit(points, zoom = 16) {
  const inset = matchMedia('(max-width:760px)').matches ? 0 : $('panel').getBoundingClientRect().right
  const small = map.getSize().x - inset < 520
  map.fitBounds(points, {
    paddingTopLeft: [inset + (small ? 65 : 85), small ? 72 : 90],
    paddingBottomRight: [small ? 106 : 152, small ? 92 : 135],
    animate: false,
    maxZoom: zoom,
  })
}
function reset(title) {
  epoch++
  layer.clearLayers()
  highlight.clearLayers()
  focus = null
  current = null
  $('mapText').textContent = title
}
function dot(point, rad, group = layer, color = yellow, interactive = false) {
  return L.circleMarker(point, {
    radius: rad,
    weight: rad > 5 ? 3 : 2,
    color,
    fillColor: '#0a0b0c',
    fillOpacity: 1,
    interactive,
  }).addTo(group)
}
function tag(point, text, down = false, group = layer) {
  const el = document.createElement('div')
  el.className =
    'station' +
    (down ? ' bottom' : '') +
    (['Union Station', 'De La Digue'].includes(text) ? ' wideTag' : '')
  el.innerHTML = '<svg><use href="#bus"/></svg><span></span>'
  el.lastChild.textContent = text
  L.marker(point, {
    interactive: false,
    keyboard: false,
    icon: L.divIcon({ className: 'stationwrap', iconSize: [0, 0], html: el }),
  }).addTo(group)
}
function path(points, color, weight, group = layer, opts = {}) {
  return L.polyline(points, {
    color,
    weight,
    opacity: 1,
    smoothFactor: 1.5,
    lineCap: 'round',
    ...opts,
  }).addTo(group)
}
function trace(points, group = layer) {
  path(points, yellow, 16, group, { opacity: 0.13, interactive: false })
  path(points, '#151200', 8, group, { interactive: false })
  return path(points, yellow, 5, group)
}
function direction(points, group = layer) {
  const j = Math.floor(points.length / 2),
    p = points[j - 1],
    q = points[j]
  if (!p || !q) return
  const a = map.project(p),
    b = map.project(q)
  const html =
    '<span class="direction" style="transform:rotate(' +
    Math.atan2(b.y - a.y, b.x - a.x) +
    'rad)"><svg><use href="#chevron"/></svg></span>'
  L.marker(map.unproject(a.add(b).divideBy(2)), {
    keyboard: false,
    interactive: false,
    icon: L.divIcon({ className: '', html, iconSize: [20, 20] }),
  }).addTo(group)
}
export async function preview() {
  reset('Winnipeg · BLUE line preview')
  const seq = epoch

  try {
    const { paths, stops } = await fetch('/preview.json').then((r) => r.json())
    if (epoch !== seq) return
    current = paths[0]
    fit(current)
    for (const p of paths.slice(1)) path(p, '#afb5bc', 1.5, layer, { opacity: 0.24, interactive: false })
    trace(current)
    stops.forEach((s, i) => {
      if (i % 3 === 0) dot(s, 4)
    })
    for (const i of [0, 13, 27, 33, 51]) dot(stops[i], 7)
    dot(stops[0], 14, layer, '#fff')
    tag(stops[0], 'Unicity Hub')
    tag(stops[27], 'Union Station')
    tag(stops[51], 'De La Digue', true)
  } catch {
    map.setView([49.846, -97.24], 11)
    $('mapText').textContent = 'Winnipeg'
  }
}
export function stopView(stop, city, area = false) {
  reset(area ? city : stop ? stop.name : city)
  if (area && stop) {
    current = [LL(stop)]
    fit(current, 11)
  } else if (stop) {
    current = [LL(stop)]
    fit(current, 14)
    dot(current[0], 10)
    tag(current[0], stop.name)
  } else map.setView([35, 0], 2)
}
export function plot(rides, click) {
  reset('Full journey · ' + rides.length + ' rides')
  map.invalidateSize({ animate: false })
  current = []
  rides.forEach((r, i) => {
    const p = r.path || r.stops.map(LL)
    current.push(...p)
    if (r.walk) path([LL(r.walk.from), LL(r.from)], '#fff', 3, layer, { dashArray: '3 6' })
    const line = path(p, r.path ? '#ffda30' : '#fff', 5, layer, {
      opacity: 0.7,
      dashArray: r.path ? null : '7 8',
    })
    line.on('click', () => click(i))
    dot(LL(r.from), 4, layer, yellow, true).on('click', () => click(i))
  })
  dot(LL(rides.at(-1).to), 7)
  dot(LL(rides[0].from), 7)
  fit(current)
}
export function select(r, i) {
  highlight.clearLayers()
  const points = r.path || r.stops.map(LL)
  focus = r.walk ? [LL(r.walk.from), ...points] : points
  fit(focus, 16)
  if (r.path) trace(points, highlight)
  else path(points, yellow, 5, highlight, { dashArray: '6 9' })
  if (r.walk) {
    path([LL(r.walk.from), LL(r.from)], '#fff', 4, highlight, { dashArray: '3 7' })
    dot(LL(r.walk.from), 6, highlight, 'white')
  }
  direction(points, highlight)
  r.stops.forEach((s) => dot(LL(s), 3, highlight))
  dot(LL(r.from), 8, highlight, 'white')
  dot(LL(r.to), 8, highlight)
  tag(LL(r.from), 'Board ' + r.line, false, highlight)
  tag(LL(r.to), 'Get off', true, highlight)
  $('mapText').textContent = 'Ride ' + (i + 1) + ' · ' + r.line + (r.path ? '' : ' · Stop sequence only')
}
$('plus').onclick = () => map.zoomIn()
$('minus').onclick = () => map.zoomOut()
$('fitBtn').onclick = () => {
  if (current) {
    fit(current)
    if (focus) {
      highlight.clearLayers()
      focus = null
      $('mapText').textContent = 'Full journey'
    }
  }
}
$('layersBtn').onclick = () => {
  $('layersBtn').setAttribute('aria-pressed', $('map').classList.toggle('light'))
}
new ResizeObserver(() => {
  cancelAnimationFrame(redraw)
  redraw = requestAnimationFrame(() => {
    map.invalidateSize({ animate: false })
    if (current) fit(focus || current, current.length === 1 ? 14 : 16)
  })
}).observe($('map'))
preview()
