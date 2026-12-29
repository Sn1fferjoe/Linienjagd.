import { preview, stopView, plot, select } from './map.mjs'
const $ = (id) => document.getElementById(id)
const el = (tag, text) => {
  const x = document.createElement(tag)
  if (text != null) x.textContent = text
  return x
}
const fmt = (t) =>
  String(Math.floor(t / 3600) % 24).padStart(2, '0') +
  ':' +
  String(Math.floor((t % 3600) / 60)).padStart(2, '0') +
  ':' +
  String(t % 60).padStart(2, '0') +
  (t >= 86400 ? ' +1' : '')
const duration = (t) => Math.floor(t / 3600) + ' h ' + Math.floor((t % 3600) / 60) + ' min'
const norm = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
const values = (id) => Number($(id).value)
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Winnipeg' }).format(new Date())
$('date').value =
  today <= '2026-12-29' || new URLSearchParams(location.search).get('challenge') === 'winnipeg'
    ? '2026-12-29'
    : today
const winnipeg = {
  name: 'Winnipeg, Manitoba, Canada',
  providers: [{ id: 'winnipeg', label: 'Winnipeg Transit' }],
}
let city = winnipeg,
  id = 'winnipeg',
  file = null,
  network = null,
  from = '20245',
  to = '',
  hours = 18,
  worker,
  job = '',
  after = null,
  results,
  opts,
  filters = new Map()
let popup,
  items = [],
  cursor = -1,
  timer,
  request,
  serial = 0,
  openField
const list = $('list'),
  panel = $('panel')
const lineChoices = {
  bus: 'Bus',
  tram: 'Tram',
  metro: 'Metro',
  rail: 'Rail',
  ferry: 'Ferry',
  other: 'Other',
}
function status(message, warning = false) {
  $('status').textContent = message
  $('status').classList.toggle('warn', warning)
}
function busy(task = '') {
  job = task
  $('cancel').hidden = !job
  $('retry').hidden = true
  $('go').disabled = !!job
  $('go').firstChild.textContent =
    task === 'plan' ? 'Searching…' : task === 'load' ? 'Loading schedule…' : 'Find best route'
  $('planner').inert = task === 'plan'
}
function resetWorker() {
  worker?.terminate()
  worker = null
  network = null
  after = null
  busy()
}
function summary() {
  const n = network
  if (!n) return
  const eligible = n.lines.filter((l) => modes().includes(l.mode) && filters.get(l.id) !== 'exclude')
  status(eligible.length + ' lines · ' + n.meta.zone.replaceAll('_', ' '))
  $('filterSummary').textContent =
    [...filters.values()].filter((v) => v === 'require').length +
    ' required · ' +
    [...filters.values()].filter((v) => v === 'exclude').length +
    ' excluded'
}
function error(msg) {
  const loading = job === 'load'
  busy()
  after = null
  status(msg, true)
  $('retry').hidden = !loading
  if (loading) {
    network = null
    worker?.terminate()
    worker = null
  }
  $('statusRow').scrollIntoView({ block: 'nearest' })
}
function load(action, refresh = false) {
  if (!city && !file) {
    error('Choose a city from the search results first.')
    return
  }
  if (!$('date').value) {
    error('Choose a travel date.')
    return
  }
  if (network && !refresh) {
    action?.()
    return
  }
  if (job === 'load' && !refresh) {
    if (action) after = action
    return
  }
  if (job) resetWorker()
  after = action
  busy('load')
  status('Opening schedule…')
  worker ??= new Worker('/thread.js')
  worker.onerror = (e) => {
    e.preventDefault()
    resetWorker()
    error('Schedule processing stopped. Retry or choose a smaller feed.')
  }
  worker.onmessage = ({ data: m }) => {
    if (m.type === 'status') status(m.message)
    if (m.type === 'error') error(m.message)
    if (m.type === 'ready') {
      network = m
      busy()
      network.stops.forEach((s) => (s.key = norm(s.name + ' ' + s.id + ' ' + s.code)))
      const available = new Set(network.lines.map((l) => l.mode))
      for (const box of $('modes').querySelectorAll('input')) {
        box.disabled = !available.has(box.value)
        if (box.disabled) box.checked = false
      }
      if (!modes().length)
        for (const box of $('modes').querySelectorAll('input:not(:disabled)')) box.checked = true
      if (from && !network.stops.some((s) => s.id === from && s.board)) {
        from = ''
        $('from').value = ''
      }
      if (to && !network.stops.some((s) => s.id === to)) {
        to = ''
        $('to').value = ''
      }
      summary()
      if (!from) {
        const s = network.stops.find((s) => s.board)
        stopView(s, city?.name || file.name, true)
      }
      const run = after
      after = null
      if (run) run()
      else if (['from', 'to'].includes(document.activeElement.id)) findStop(document.activeElement)
    }
    if (m.type === 'result') {
      busy()
      results = m.result
      showResults()
    }
  }
  worker.postMessage({
    type: 'load',
    date: $('date').value,
    id,
    file: file && (!worker.loadedFile || refresh) ? file : null,
    refresh,
  })
  if (file) worker.loadedFile = true
}
$('cancel').onclick = () => {
  resetWorker()
  status('Cancelled. Start again when ready.')
  $('go').focus()
}
$('retry').onclick = $('refresh').onclick = () => {
  network = null
  load(null, true)
}
function close() {
  clearTimeout(timer)
  request?.abort()
  serial++
  if (popup) {
    popup.setAttribute('aria-expanded', 'false')
    popup.removeAttribute('aria-activedescendant')
  }
  list.hidden = true
  popup = null
  items = []
  cursor = -1
}
function position() {
  if (!popup || list.hidden) return
  const r = (popup.closest('.field') || popup).getBoundingClientRect(),
    h = window.visualViewport?.height || innerHeight,
    y = window.visualViewport?.offsetTop || 0
  if (r.bottom < y || r.top > h + y) {
    close()
    return
  }
  const down = h + y - r.bottom,
    above = r.top - y,
    up = down < 200 && above > down
  Object.assign(list.style, {
    left: r.left + 'px',
    width: r.width + 'px',
    top: up ? 'auto' : r.bottom + 6 + 'px',
    bottom: up ? innerHeight - r.top + 6 + 'px' : 'auto',
    maxHeight: Math.min(310, Math.max(80, (up ? above : down) - 14)) + 'px',
  })
}
function suggest(input, data, empty) {
  if (document.activeElement !== input) return
  popup = input
  items = data
  cursor = -1
  list.replaceChildren()
  input.removeAttribute('aria-activedescendant')
  input.setAttribute('aria-expanded', 'true')
  list.hidden = false
  list.setAttribute('aria-label', input.id === 'city' ? 'Matching cities' : 'Matching stops')
  if (!data.length) {
    const msg = el('div', empty)
    msg.setAttribute('role', 'option')
    msg.setAttribute('aria-disabled', 'true')
    list.append(msg)
  }
  data.forEach((x, i) => {
    const row = el('div', x.name)
    row.id = 'option' + i
    row.setAttribute('role', 'option')
    row.setAttribute('aria-selected', 'false')
    if (x.sub) row.append(el('span', x.sub))
    row.onpointerdown = (e) => {
      if (e.pointerType === 'mouse') e.preventDefault()
    }
    row.onclick = () => choose(input, x)
    list.append(row)
  })
  position()
}
function choose(input, x) {
  close()
  input.value = x.name
  input.blur()
  if (input.id === 'city') {
    file = null
    city = x
    $('operator').replaceChildren(...city.providers.map((p) => new Option(p.label, p.id)))
    $('operatorBox').hidden = city.providers.length === 1
    changeFeed()
  } else {
    input.value = x.name + ' · ' + (x.code || x.id)
    if (input.id === 'from') {
      from = x.id
      stopView(x, city?.name)
    } else to = x.id
    summary()
  }
}
function changeFeed() {
  resetWorker()
  filters.clear()
  $('filterSummary').textContent = ''
  id = $('operator').value
  to = ''
  $('to').value = ''
  from = id === 'winnipeg' ? '20245' : ''
  $('from').value = from ? 'Unicity Hub' : ''
  for (const x of $('modes').querySelectorAll('input')) {
    x.checked = id !== 'winnipeg' || x.value === 'bus'
    x.disabled = false
  }
  if (from) preview()
  else stopView(null, city.name)
  load()
}
$('operator').onchange = changeFeed
function findCity() {
  const field = $('city'),
    q = field.value.trim()
  if (q.length < 2) {
    let recent
    try {
      recent = JSON.parse(localStorage.getItem('lj_last_city'))
    } catch {}
    suggest(
      field,
      [
        ...(recent?.name && recent.name !== winnipeg.name ? [recent] : []),
        winnipeg,
        { name: 'Berlin, Germany', providers: [{ id: 'vbb', label: 'VBB · Berlin and Brandenburg' }] },
      ],
      '',
    )
    return
  }
  const key = serial
  suggest(field, [], 'Searching networks…')
  timer = setTimeout(async () => {
    try {
      request = new AbortController()
      const res = await fetch('/api/cities?q=' + encodeURIComponent(q), { signal: request.signal })
      if (!res.ok) throw Error()
      const data = await res.json()
      if (key === serial)
        suggest(
          field,
          data.map((c) => ({
            ...c,
            sub:
              c.providers.length === 1
                ? c.providers[0].label
                : c.providers.length + ' available schedules',
          })),
          'No matching network. Try a nearby city or import a GTFS ZIP.',
        )
    } catch (e) {
      if (key === serial) suggest(field, [], 'Search unavailable. Check your connection and retry.')
    }
  }, 150)
}
function findStop(input) {
  if (!network) {
    load()
    return
  }
  const q = norm(input.value),
    front = [],
    more = []
  for (const s of network.stops) {
    if (input.id === 'from' && !s.board) continue
    if (s.key.startsWith(q) || s.id === q || s.code === q) front.push(s)
    else if (more.length < 12 && s.key.includes(q)) more.push(s)
    if (front.length === 12) break
  }
  suggest(
    input,
    front
      .concat(more)
      .slice(0, 12)
      .map((s) => ({
        ...s,
        sub: 'Stop ' + (s.code || s.id) + (s.code && s.code !== s.id ? ' · ' + s.id : ''),
      })),
    'No matching stops in this schedule.',
  )
}
for (const name of ['city', 'from', 'to']) {
  const input = $(name)
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-controls', 'list')
  input.setAttribute('aria-expanded', 'false')
  input.setAttribute('aria-autocomplete', 'list')
  input.onfocus = () => {
    openField = input
    close()
    input.select()
    if (name === 'city') findCity()
    else if (!network) load()
    else findStop(input)
  }
  input.oninput = () => {
    close()
    if (name === 'city') {
      resetWorker()
      filters.clear()
      $('filterSummary').textContent = ''
      city = null
      file = null
      from = to = ''
      $('from').value = $('to').value = ''
      $('operatorBox').hidden = true
      status('Choose a city to load its schedule.')
      findCity()
    } else {
      if (name === 'from') from = ''
      else to = ''
      findStop(input)
    }
  }
  input.onkeydown = (e) => {
    if (e.isComposing) return
    if (e.key === 'Escape' || e.key === 'Tab') {
      close()
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (items.length) choose(input, items[Math.max(0, cursor)])
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    if (!popup) {
      name === 'city' ? findCity() : findStop(input)
      return
    }
    if (!items.length) return
    list.children[cursor]?.setAttribute('aria-selected', 'false')
    cursor =
      (cursor + (e.key === 'ArrowDown' ? 1 : cursor === -1 ? 0 : -1) + items.length) % items.length
    const row = list.children[cursor]
    row.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', row.id)
    row.scrollIntoView({ block: 'nearest' })
  }
}
document.addEventListener('pointerdown', (e) => {
  if (!list.contains(e.target) && e.target !== popup) close()
})
document.addEventListener('focusin', (e) => {
  if (e.target !== openField) close()
})
for (const target of [panel, window, window.visualViewport].filter(Boolean))
  for (const event of ['scroll', 'resize']) target.addEventListener(event, position, { passive: true })
$('date').onchange = () => {
  if (job) resetWorker()
  network = null
  load()
}
$('import').onclick = () => $('uploadBox').showModal()
$('helpBtn').onclick = () => $('info').showModal()
for (const btn of document.querySelectorAll('dialog .x'))
  btn.onclick = () => btn.closest('dialog').close()
$('file').onchange = () => {
  const f = $('file').files[0]
  if (!f) return
  $('uploadBox').close()
  $('file').value = ''
  resetWorker()
  filters.clear()
  city = null
  file = f
  id = 'local'
  for (const box of $('modes').querySelectorAll('input')) {
    box.checked = true
    box.disabled = false
  }
  $('city').value = f.name
  $('operatorBox').hidden = true
  from = to = ''
  $('from').value = $('to').value = ''
  stopView(null, 'Local schedule')
  edit()
  load()
}
for (const b of document.querySelectorAll('[data-hours]')) {
  b.setAttribute('aria-pressed', String(+b.dataset.hours === hours))
  b.onclick = () => {
    hours = +b.dataset.hours
    $('hours').value = ''
    $('hours').parentElement.classList.remove('active')
    for (const x of document.querySelectorAll('[data-hours]')) x.setAttribute('aria-pressed', b === x)
  }
}
$('hours').oninput = () => {
  const custom = $('hours').value !== ''
  $('hours').parentElement.classList.toggle('active', custom)
  for (const b of document.querySelectorAll('[data-hours]'))
    b.setAttribute('aria-pressed', !custom && +b.dataset.hours === hours)
}
$('settings').onclick = () => {
  const open = $('prefs').hidden
  $('prefs').hidden = !open
  $('settings').setAttribute('aria-expanded', open)
  if (open) {
    if (!network && !job) load()
    $('settings').scrollIntoView({ block: 'start' })
  }
}
function modes() {
  return [...$('modes').querySelectorAll('input:checked')].map((x) => x.value)
}
for (const [key, text] of Object.entries(lineChoices)) {
  const label = el('label'),
    box = el('input')
  box.type = 'checkbox'
  box.value = key
  box.checked = key === 'bus'
  box.onchange = summary
  label.className = 'check'
  label.append(box, text)
  $('modes').append(label)
}
function renderFilters() {
  const q = norm($('lineQ').value)
  const a = network.lines
    .filter((l) => norm([l.name, l.long, l.agency, l.id].join(' ')).includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  $('lines').replaceChildren()
  for (const l of a.slice(0, 100)) {
    const row = el('label'),
      txt = el('div', l.name),
      choice = el('select')
    txt.append(el('span', [l.long !== l.name ? l.long : '', l.agency, l.id].filter(Boolean).join(' · ')))
    for (const option of ['allow', 'require', 'exclude'])
      choice.add(new Option(option[0].toUpperCase() + option.slice(1), option))
    choice.value = filters.get(l.id) || 'allow'
    choice.onchange = () => {
      filters.set(l.id, choice.value)
      summary()
    }
    row.append(txt, choice)
    $('lines').append(row)
  }
  if (!a.length) $('lines').append(el('p', 'No matching routes.'))
  if (a.length > 100)
    $('lines').prepend(el('p', 'First 100 of ' + a.length + ' lines. Search to narrow this list.'))
}
$('lineQ').oninput = renderFilters
$('filterBtn').onclick = () =>
  load(() => {
    renderFilters()
    $('filters').showModal()
  })
$('done').onclick = () => $('filters').close()
function plan() {
  if (!from || ($('to').value && !to)) {
    error('Select the stop from the suggestions.')
    $(!from ? 'from' : 'to').focus()
    return
  }
  if (!modes().length) {
    error('Select a transport mode under Route preferences.')
    return
  }
  const lines = (key) => [...filters].filter(([, value]) => value === key).map(([id]) => id)
  const [h, m] = $('time').value.split(':').map(Number)
  opts = {
    date: $('date').value,
    start: h * 3600 + m * 60,
    duration: Math.round((values('hours') || hours) * 3600),
    ms: values('budget'),
    speed: values('speed'),
    limit: values('limit'),
    estimate: $('estimate').checked,
    buffer: values('buffer') * 60,
    from,
    to,
    modes: modes(),
    excluded: lines('exclude'),
    required: lines('require'),
  }
  busy('plan')
  status('Preparing search…')
  $('cancel').focus()
  if (city)
    try {
      localStorage.setItem(
        'lj_last_city',
        JSON.stringify({ name: city.name, providers: city.providers }),
      )
    } catch {}
  worker.postMessage({ type: 'plan', options: opts })
}
$('planner').onsubmit = (e) => {
  e.preventDefault()
  close()
  load(plan)
}
function edit() {
  $('results').hidden = true
  $('planner').hidden = false
  $('statusRow').hidden = false
  document.body.classList.remove('showing')
  panel.scrollTop = 0
  summary()
}
$('back').onclick = () => {
  edit()
  const s = network.stops.find((s) => s.id === from)
  if (s) stopView(s, city?.name)
  $('settings').focus({ preventScroll: true })
  window.scrollTo(0, 0)
}
function showResults() {
  $('planner').hidden = true
  $('statusRow').hidden = true
  $('results').hidden = false
  document.body.classList.add('showing')
  $('choice').replaceChildren(
    ...results.candidates.map(
      (r, i) =>
        new Option(
          (i === 0 ? 'Best found' : 'Option ' + (i + 1)) +
            ' · ' +
            r.coverage +
            ' lines · ' +
            duration(r.duration) +
            ' · ' +
            r.meters +
            ' m',
          i,
        ),
    ),
  )
  $('alt').hidden = results.candidates.length < 2
  renderResult()
  window.scrollTo(0, 0)
  panel.scrollTop = 0
  $('score').focus({ preventScroll: true })
}
$('choice').onchange = renderResult
function chosen() {
  return results.candidates[values('choice')]
}
function renderResult() {
  const r = chosen(),
    meta = network.meta
  $('score').textContent = r.coverage + ' of ' + r.total + ' lines'
  $('totals').textContent =
    ((100 * r.coverage) / r.total).toFixed(1) +
    '% · ' +
    duration(r.duration) +
    ' · ' +
    r.meters +
    ' m walking · ' +
    r.transfers +
    ' transfers'
  $('report').replaceChildren(
    ...[
      'Best found in ' +
        results.passes +
        ' passes (' +
        (results.ms / 1000).toFixed(2) +
        ' s). Optimality is unproven.',
      (city?.providers.find((p) => p.id === id)?.label || file?.name || meta.agency) +
        ' · ' +
        opts.date +
        ' · ' +
        meta.zone,
      (meta.downloaded ? 'Downloaded ' + new Date(meta.downloaded).toLocaleString() : 'Local import') +
        (meta.version ? ' · ' + meta.version : '') +
        (meta.start ? ' · Feed ' + meta.start + ' – ' + meta.end : ''),
      r.missing.length ? 'Not covered · ' + r.missing.join(', ') : 'All eligible lines covered.',
      meta.skipped ? meta.skipped + ' invalid or unusable trips skipped.' : '',
      meta.frequencySkipped ? 'Non-exact frequency windows were excluded.' : '',
      r.rides.some((x) => x.walk)
        ? 'Walking links connect stops schematically. Check the pedestrian route.'
        : '',
      r.rides.some((x) => !x.path)
        ? 'Dashes show stop order or walking links, not street geometry.'
        : '',
    ]
      .filter(Boolean)
      .map((x) => el('p', x)),
  )
  $('warning').textContent = [
    'Scheduled times only.',
    r.estimated ? 'Check estimated walks for crossings and barriers.' : '',
    r.approximate ? 'Some stop times are approximate.' : '',
    r.rides.some((x) => x.slack < 60) ? 'Some connections have under a minute to spare.' : '',
  ].join(' ')
  const timeline = $('timeline')
  timeline.replaceChildren()
  function chooseLeg(i, scroll) {
    timeline.querySelector('[aria-current]')?.removeAttribute('aria-current')
    const b = timeline.children[i]
    b.setAttribute('aria-current', 'step')
    select(r.rides[i], i)
    if (scroll) b.scrollIntoView({ block: 'nearest' })
  }
  r.rides.forEach((x, i) => {
    const b = el('button'),
      num = el('span', x.line),
      text = el('div')
    num.className = 'number'
    b.className = 'leg'
    if (x.walk)
      text.append(
        el(
          'span',
          (x.walk.kind === 'estimate' ? 'Estimated walk' : 'Walk') +
            ' · ' +
            x.walk.meters +
            ' m · ' +
            Math.ceil(x.walk.seconds / 60) +
            ' min',
        ),
      )
    text.append(
      el('b', fmt(x.dep) + '  ' + x.from.name),
      el('span', x.mode + ' · ' + (x.head || x.line)),
      el('b', fmt(x.arr) + '  ' + x.to.name),
    )
    const extra = el(
      'span',
      (i
        ? Math.ceil(x.buffer / 60) + ' min buffer · ' + Math.floor(x.slack / 60) + ' min spare · '
        : '') +
        x.coverage +
        '/' +
        r.total +
        ' lines',
    )
    extra.className = 'extra'
    text.append(extra)
    b.append(num, text)
    b.onclick = () => chooseLeg(i, false)
    timeline.append(b)
  })
  plot(r.rides, (i) => chooseLeg(i, true))
}
$('export').onclick = () => {
  const blob = new Blob(
    [
      JSON.stringify(
        { source: city?.name || file?.name, meta: network.meta, options: opts, itinerary: chosen() },
        null,
        2,
      ),
    ],
    { type: 'application/json' },
  )
  const a = el('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'Linienjagd-' + opts.date + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
