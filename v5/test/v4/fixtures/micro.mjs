import JSZip from '../../../public/jszip.min.js'
export const opts = {
  date: '2026-12-29',
  start: 32100,
  from: 'S',
  duration: 1500,
  buffer: 180,
  limit: 400,
  estimate: false,
  speed: 4,
  modes: ['bus'],
  required: [],
  excluded: [],
  ms: 400,
}
export const rows = {
  agency: 'agency_name,agency_url,agency_timezone\nD Lab,https://example.org,America/Winnipeg',
  calendar_dates: 'service_id,date,exception_type\nWD,20261229,1\nWD,20261230,2\nEV,20261230,1',
  stops:
    'stop_id,stop_name,stop_lat,stop_lon\nS,Start,49.81,-97\nP,Park,49.82,-97\nQ,Quay,49.821,-97\nR,River,49.83,-97\nT,Terminal,49.84,-97',
  pathways: 'pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional,length\nW,P,Q,1,0,180',
  routes: 'route_id,route_short_name,route_type\nL1,L1,3\nL2,L2,3\nL3,L3,3',
  trips: 'route_id,service_id,trip_id\nL1,WD,t1\nL2,WD,t2\nL3,WD,t3\nL3,WD,t4',
  stop_times: [
    'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type,drop_off_type',
    't1,S,1,08:55:00,08:55:00,0,0',
    't1,P,2,09:00:00,09:00:00,0,0',
    't2,Q,1,09:06:00,09:06:00,0,0',
    't2,R,2,09:09:00,09:09:00,0,0',
    't3,Q,1,09:08:00,09:08:00,0,0',
    't3,T,2,09:17:00,09:17:00,0,0',
    't4,R,1,09:12:00,09:12:00,0,0',
    't4,T,2,09:16:00,09:16:00,0,0',
  ].join('\n'),
}
export async function micro(changes = {}) {
  const zip = new JSZip()
  for (const [file, content] of Object.entries({ ...rows, ...changes }))
    zip.file(file + '.txt', content, { date: new Date('2026-12-28T00:00:00Z') })
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
