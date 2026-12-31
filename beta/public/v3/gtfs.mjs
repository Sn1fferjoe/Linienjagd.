// Column projection keeps the expensive stop_times pass off the UI thread.
// Quoted commas, escaped quotes, embedded newlines, UTF-8 chunk boundaries.
const num = (x, f = 0) => (x !== '' && Number.isFinite(+x) ? +x : f)
const dateKey = (d) => d.toISOString().slice(0, 10).replaceAll('-', '')
export const clock = (t) => {
  const m = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(t)
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : -1
}
function split(line) {
  if (!line.includes('"')) return line.split(',')
  const out = []
  let quoted = false,
    field = ''
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        field += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && c === ',') {
      out.push(field)
      field = ''
    } else field += c
  }
  if (quoted) return null
  out.push(field)
  return out
}
export async function csv(zip, name, consume, required = false, keep = null) {
  const files = zip.file(new RegExp('(^|/)' + name + '\\.txt$', 'i'))
  if (files.length > 1) throw Error('Choose one feed per archive. Duplicate ' + name + '.txt.')
  if (!files.length) {
    if (required) throw Error('Missing ' + name + '.txt. Import a GTFS schedule ZIP.')
    return
  }
  const f = files[0],
    d = f._data
  let cols,
    rest = '',
    pending = '',
    bytes = 0,
    first = false
  function row(line) {
    if (pending) {
      line = pending + '\n' + line
      pending = ''
    }
    if (line.endsWith('\r')) line = line.slice(0, -1)
    if (!line) return
    if (line.length > 1048576) throw Error('Oversized CSV row in ' + name)
    if (first && !line.startsWith('"') && !keep.ids.has(line.slice(0, line.indexOf(',')))) return
    const fields = split(line)
    if (!fields) {
      pending = line
      return
    }
    if (!cols) {
      cols = Object.create(null)
      fields.forEach((h, i) => (cols[h.trim()] = i))
      first = keep && cols[keep.key] === 0 && name === 'stop_times'
      return
    }
    if (keep && !keep.ids.has(fields[cols[keep.key]])) return
    if (keep?.raw) return consume(fields, cols)
    const item = Object.create(null)
    for (const key in cols) item[key] = fields[cols[key]] ?? ''
    consume(item)
  }
  const decoder = new TextDecoder()
  function feed(chunk) {
    bytes += chunk.length
    if (bytes > 850e6 || bytes > d.uncompressedSize) throw Error('Invalid or oversized archive entry.')
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = lines.pop()
    if (rest.length > 1048576) throw Error('Oversized CSV line.')
    for (const l of lines) row(l)
  }
  let stream
  if (typeof DecompressionStream === 'function' && d.compression?.magic === '\x08\x00') {
    try {
      stream = new Blob([d.compressedContent])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw'))
    } catch {}
  }
  if (stream) {
    const reader = stream.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        feed(value)
      }
    } catch (e) {
      await reader.cancel().catch(() => {})
      throw e
    }
  } else {
    await new Promise((ok, fail) => {
      const s = f.internalStream('uint8array')
      s.on('data', (v) => {
        try {
          feed(v)
        } catch (e) {
          s.pause()
          fail(e)
        }
      })
        .on('error', fail)
        .on('end', ok)
        .resume()
    })
  }
  row(rest + decoder.decode())
  if (pending || bytes !== d.uncompressedSize || (required && !cols))
    throw Error('Incomplete ' + name + '.txt.')
}
export function mode(t) {
  if ([3, 11, 800, 716].includes(t) || (t >= 700 && t <= 714) || (t >= 200 && t < 210)) return 'bus'
  if (t === 0 || t === 5 || (t >= 900 && t <= 906)) return 'tram'
  if (t === 1 || t === 12 || (t >= 400 && t <= 405)) return 'metro'
  if (t === 2 || (t >= 100 && t < 120) || (t >= 300 && t < 400)) return 'rail'
  return [4, 1000, 1200].includes(t) ? 'ferry' : 'other'
}
export function distance(a, b) {
  const rad = Math.PI / 180
  return (
    12742000 *
    Math.asin(
      Math.min(
        1,
        Math.hypot(
          Math.sin(((a.lat - b.lat) * rad) / 2),
          Math.sqrt(Math.cos(a.lat * rad) * Math.cos(b.lat * rad)) *
            Math.sin(((a.lon - b.lon) * rad) / 2),
        ),
      ),
    )
  )
}
export function serviceDays(date, cal, exceptions) {
  const base = Date.parse(date + 'T00:00:00Z')
  if (!Number.isFinite(base) || dateKey(new Date(base)) !== date.replaceAll('-', ''))
    throw Error('Choose a valid date.')
  return [-1, 0, 1, 2].map((n) => {
    const d = new Date(base + 86400000 * n),
      key = dateKey(d),
      wd = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][d.getUTCDay()]
    const set = new Set(
      cal
        .filter((r) => r[wd] === '1' && r.start_date <= key && r.end_date >= key)
        .map((r) => r.service_id),
    )
    for (const x of exceptions)
      if (x.date === key) {
        if (x.exception_type === '1') set.add(x.service_id)
        if (x.exception_type === '2') set.delete(x.service_id)
      }
    return { key, set, offset: n * 86400 }
  })
}
// Packed event layout [stop, arrival, departure, flags, sequence].
export const STEP = 5
export async function ingest(zip, date, progress = () => {}) {
  const started = performance.now()
  const entries = Object.values(zip.files)
  if (entries.length > 512 || entries.reduce((t, f) => t + (f._data?.uncompressedSize || 0), 0) > 1.2e9)
    throw Error('Archive too large for on-device planning. Try a regional feed.')
  const cal = [],
    exceptions = [],
    agencies = new Map(),
    stops = [],
    stopIDs = new Map(),
    routes = new Map(),
    trips = new Map(),
    rules = new Map(),
    paths = new Map()
  let info = {},
    skipped = 0,
    events = 0,
    frequencySkipped = 0
  progress('Reading service dates')
  await csv(zip, 'agency', (a) => agencies.set(a.agency_id || '', a), true)
  const owner = [...agencies.values()][0],
    zone = owner?.agency_timezone
  if (!zone || [...agencies.values()].some((a) => a.agency_timezone !== zone))
    throw Error('This planner needs one agency time zone per feed.')
  await csv(zip, 'feed_info', (f) => (info = f))
  await csv(zip, 'calendar', (r) => cal.push(r))
  await csv(zip, 'calendar_dates', (r) => exceptions.push(r))
  const days = serviceDays(date, cal, exceptions)
  if (!days[1].set.size)
    throw Error('No scheduled service on ' + date + '. Choose another date or feed.')
  progress('Indexing stops and routes')
  await csv(
    zip,
    'stops',
    (s) => {
      if (!s.stop_id || stopIDs.has(s.stop_id)) throw Error('Missing or duplicate stop ID.')
      const lat = num(s.stop_lat, NaN),
        lon = num(s.stop_lon, NaN)
      if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return
      stopIDs.set(s.stop_id, stops.length)
      stops.push({
        id: s.stop_id,
        name: s.stop_name || s.stop_id,
        code: s.stop_code || '',
        lat,
        lon,
        parent: s.parent_station,
      })
    },
    true,
  )
  const isWinnipeg = /winnipeg transit/i.test(owner.agency_name)
  await csv(
    zip,
    'routes',
    (r) => {
      const id = r.route_id,
        name = r.route_short_name || r.route_long_name || id,
        t = +r.route_type
      if (!id || routes.has(id)) throw Error('Missing or duplicate route ID.')
      if (
        t === 715 ||
        (t >= 1500 && t <= 1507) ||
        (isWinnipeg && /^(10[1-9]|11[0-2])$/.test(name)) ||
        /\b(on[- ]?(demand|request)|dial.a.ride|rufbus|bedarfsbus)\b/i.test(
          [name, r.route_long_name, r.route_desc].join(' '),
        )
      )
        return
      routes.set(id, {
        id,
        name,
        long: r.route_long_name || '',
        mode: mode(t),
        agency: (agencies.get(r.agency_id) || owner).agency_name,
      })
    },
    true,
  )
  await csv(
    zip,
    'trips',
    (t) => {
      const route = routes.get(t.route_id)
      if (!route || !days.some((d) => d.set.has(t.service_id))) return
      if (!t.trip_id || trips.has(t.trip_id)) throw Error('Missing or duplicate trip ID.')
      trips.set(t.trip_id, {
        id: t.trip_id,
        service: t.service_id,
        route,
        accessible: t.wheelchair_accessible === '1',
        head: t.trip_headsign || '',
        shape: t.shape_id,
        e: [],
        bad: false,
        freq: null,
      })
    },
    true,
  )
  await csv(zip, 'frequencies', (r) => {
    const trip = trips.get(r.trip_id)
    if (!trip) return
    trip.freq ??= []
    const start = clock(r.start_time),
      end = clock(r.end_time),
      step = +r.headway_secs
    if (r.exact_times !== '1' || start < 0 || end <= start || !Number.isInteger(step) || step < 1) {
      frequencySkipped++
      return
    }
    trip.freq.push({ start, end, step })
  })
  progress('Reading scheduled stop times')
  await csv(
    zip,
    'stop_times',
    (r, c) => {
      const trip = trips.get(r[c.trip_id])
      if (trip.bad) return
      const stop = stopIDs.get(r[c.stop_id]),
        seq = num(r[c.stop_sequence], -1)
      const a = clock(r[c.arrival_time]),
        d = clock(r[c.departure_time])
      // Never bridge a missing stop or synthesize times. Through travel is allowed
      // past untimed stops, but boarding and alighting there are disabled.
      if (
        stop == null ||
        seq < 0 ||
        !Number.isInteger(seq) ||
        r[c.start_pickup_drop_off_window] ||
        r[c.end_pickup_drop_off_window] ||
        (a < 0 && r[c.arrival_time]) ||
        (d < 0 && r[c.departure_time]) ||
        (a >= 0 && d >= 0 && a > d)
      ) {
        trip.bad = true
        return
      }
      const flags =
        (num(r[c.pickup_type]) === 0 && d >= 0 ? 1 : 0) |
        (num(r[c.drop_off_type]) === 0 && a >= 0 ? 2 : 0) |
        (r[c.timepoint] === '0' ? 4 : 0)
      trip.e.push(stop, a, d, flags, seq)
      if (++events > 6500000) throw Error('Too many active stop times. Try a smaller regional feed.')
    },
    true,
    { key: 'trip_id', ids: trips, raw: true },
  )
  progress('Checking trips and transfers')
  const runs = [],
    lines = [],
    boardable = new Set(),
    served = new Set()
  let expanded = 0
  for (const t of trips.values()) {
    let e = t.e
    if (t.bad || e.length < 10) {
      skipped++
      continue
    }
    for (let j = 5; j < e.length; j += 5)
      if (e[j + 4] <= e[j - 1]) {
        e = Array.from({ length: e.length / 5 }, (_, i) => e.slice(i * 5, i * 5 + 5))
          .sort((a, b) => a[4] - b[4])
          .flat()
        break
      }
    let last = -1,
      seq = -1,
      first = -1,
      canRide = false
    for (let j = 0; j < e.length; j += 5) {
      const arr = e[j + 1],
        dep = e[j + 2]
      if (e[j + 4] <= seq || (arr >= 0 && arr < last) || (dep >= 0 && dep < last)) {
        t.bad = true
        break
      }
      seq = e[j + 4]
      last = Math.max(last, arr, dep)
      if (e[j + 3] & 2 && first >= 0 && first !== e[j]) canRide = true
      if (first < 0 && e[j + 3] & 1) first = e[j]
    }
    if (t.bad || !canRide || e[2] < 0 || last > 172800) {
      skipped++
      continue
    }
    t.e = Int32Array.from(e)
    for (const day of days) {
      if (!day.set.has(t.service)) continue
      const add = (shift) => {
        if (last + shift < 0 || e[2] + shift >= 259200) return
        if ((expanded += e.length / 5) > 8500000)
          throw Error('Expanded schedule exceeds the on-device limit.')
        runs.push({ t, day, shift })
        if (t.route.index == null) {
          t.route.index = lines.length
          lines.push(t.route)
        }
        if (day.offset === 0) t.route.today = true
        for (let j = 0; j < e.length; j += 5) {
          served.add(e[j])
          if (e[j + 3] & 1 && j + 5 < e.length) boardable.add(e[j])
        }
      }
      if (!t.freq) add(day.offset)
      else
        for (const f of t.freq) for (let v = f.start; v < f.end; v += f.step) add(day.offset + v - e[2])
    }
  }
  if (!lines.some((l) => l.today))
    throw Error(
      'No fixed, timed trips found on ' + date + '. Frequency-only and on-demand trips are excluded.',
    )
  const pair = (a, b) => a * stops.length + b
  const link = (a, b, meters, sec, kind) => {
    if (a === b || !Number.isFinite(meters)) return
    if (!paths.has(a)) paths.set(a, new Map())
    paths.get(a).set(b, { a, b, meters: Math.ceil(meters), sec, kind })
  }
  await csv(zip, 'transfers', (r) => {
    const a = stopIDs.get(r.from_stop_id),
      b = stopIDs.get(r.to_stop_id)
    if (a == null || b == null) return
    const k = pair(a, b)
    if (!rules.has(k)) rules.set(k, [])
    const type = +r.transfer_type
    rules
      .get(k)
      .push({
        type,
        min: Math.max(0, num(r.min_transfer_time)),
        ft: r.from_trip_id,
        tt: r.to_trip_id,
        fr: r.from_route_id,
        tr: r.to_route_id,
      })
    if (type < 3 && !r.from_trip_id && !r.to_trip_id && !r.from_route_id && !r.to_route_id)
      link(a, b, distance(stops[a], stops[b]), 0, 'transfer')
  })
  await csv(zip, 'pathways', (r) => {
    const a = stopIDs.get(r.from_stop_id),
      b = stopIDs.get(r.to_stop_id)
    if (a == null || b == null) return
    const meters = +r.length || distance(stops[a], stops[b]),
      sec = num(r.traversal_time)
    link(a, b, meters, sec, 'pathway')
    if (r.is_bidirectional === '1') link(b, a, meters, sec, 'pathway')
  })
  stops.forEach((s) => (s.parent = stopIDs.get(s.parent)))
  const meta = {
    date,
    zone,
    agency: owner.agency_name,
    version: info.feed_version,
    start: info.feed_start_date,
    end: info.feed_end_date,
    events,
    skipped,
    frequencySkipped,
    runs: runs.length,
    importMs: Math.round(performance.now() - started),
  }
  return { stops, stopIDs, lines, runs, days, paths, rules, pair, boardable, served, meta }
}
