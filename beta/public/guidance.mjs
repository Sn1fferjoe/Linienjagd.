import {distance} from './v3/gtfs.mjs'
import {clock} from './icons.mjs'
import {dateShift} from './journey.mjs'

// Anchor wall-clock seconds to the itinerary date. Bus service crosses
// midnight, so 00:10 on the next calendar day can be 24:10 in the plan.
export function relativeNow(date,today,seconds){
  return (Date.parse(today)-Date.parse(date))/86400000*86400+seconds
}

// Compare scheduled local times only. A route number on its own is ambiguous.
export function predictions(data){
  const root=data?.stopSchedule||data?.['stop-schedule']
  const groups=root?.routeSchedules||root?.['route-schedules']
  if(!Array.isArray(groups))throw Error('Keine Abfahrtsdaten')
  return groups.flatMap(r=>(r.scheduledStops||r['scheduled-stops']||[]).flatMap(x=>{
    const a=x.times?.departure||x.times?.arrival
    if(!a?.scheduled)return []
    const t=a.estimated||a.scheduled
    const shift=(Date.parse(t)-Date.parse(a.scheduled))/1000
    if(!Number.isFinite(shift))return []
    return [{predicted:!!a.estimated,line:String(r.route?.number||r.route?.key),head:x.variant?.name||r.route?.name,t,scheduled:a.scheduled,shift,late:Math.round(shift/60),cancel:String(x.cancelled)==='true'}]
  })).sort((a,b)=>a.t.localeCompare(b.t))
}
export function matchRide(r,day,rows){
  const when=dateShift(day,Math.floor(r.dep/86400))+'T'+clock(r.dep).slice(0,5)
  const candidates=rows?.filter(x=>x.line.toLowerCase()===r.line.toLowerCase()&&x.scheduled.slice(0,16)===when)||[]
  const exact=candidates.filter(x=>x.head&&x.head===r.head)
  const row=candidates.length===1?candidates[0]:exact.length===1?exact[0]:null
  return row&&(row.predicted||row.cancel)?row:null
}
export function outlook(plan,day,byStop,now,first=0){
  let previous=0,risk=false,seen=0,cancel=false,missed=false
  const rows=plan.rides.map((r,i)=>{
    if(i<first)return null
    const row=matchRide(r,day,byStop.get(r.from.id))
    const shift=row?.shift||0
    if(row)seen++
    if(row?.cancel)cancel=true
    if(i>first&&previous-shift>r.slack)risk=true
    if(i===first&&now!=null&&(i===0?plan.dep:r.dep)+shift<now)missed=true
    previous=shift
    return row
  })
  return {rows,seen,cancel,risk,missed,arrival:plan.arr+previous}
}
export function routeGap(fix,paths){
  let best=Infinity
  for(const path of paths){
    for(let i=1;i<path.length;i++){
      const [y,x]=path[i-1],[v,u]=path[i]
      const ax=(x-fix.lon)*71640,ay=(y-fix.lat)*111195,dx=(u-x)*71640,dy=(v-y)*111195
      const t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy||1)))
      best=Math.min(best,Math.hypot(ax+dx*t,ay+dy*t))
    }
  }
  return best
}
export function guidance(fix,plan,leg){
  const ride=plan.rides[leg]
  let near=Infinity,index=0
  ride.stops.forEach((s,i)=>{const d=distance(s,fix);if(d<near){near=d;index=i}})
  const pt=p=>[p.lat,p.lon]
  const walks=[ride.walk,leg===plan.rides.length-1&&plan.exit].filter(Boolean)
  const gap=routeGap(fix,[ride.path||ride.stops.map(pt),...walks.map(w=>[pt(w.from),...(w.path||[]),pt(w.to)])])
  return {remaining:fix.accuracy<=100&&near<Math.max(80,fix.accuracy)?ride.stops.length-1-index:null,
    away:fix.accuracy<=100&&gap>Math.max(150,2*fix.accuracy),meters:Math.round(distance(fix,ride.to))}
}
