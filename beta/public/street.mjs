import {rank,summarize} from './journey.mjs'
function decode(s){
  if(!s)return null
  let i=0,lat=0,lon=0
  const path=[]
  function value(){
    let x=0,step=0,c
    do{
      c=s.charCodeAt(i++)-63
      if(!Number.isInteger(c)||c<0||c>63||step>30)throw Error()
      x|=(c&31)<<step
      step+=5
    }while(c>=32)
    return (x&1)?~(x>>>1):x>>>1
  }
  while(i<s.length){
    lat+=value();lon+=value()
    if(Math.abs(lat)>9000000||Math.abs(lon)>18000000||path.length>=20000)throw Error()
    path.push([lat/1e5,lon/1e5])
  }
  return path.length>=2?path:null
}
const id=v=>String(v||'').split(':').at(-1)
const point=p=>({id:id(p.stop?.gtfsId),name:p.name,lat:p.lat,lon:p.lon})
function parse(legs,o){
  const epochBase=Date.parse(o.date+'T00:00:00-05:00')
  const sec=epoch=>(Number(epoch)-epochBase)/1000
  let walk=null,until=-Infinity
  const rides=[]
  for(const leg of legs){
    const dep=sec(leg.startTime),arr=sec(leg.endTime),path=decode(leg.legGeometry?.points)
    if(!Number.isFinite(dep+arr)||arr<dep||dep<until)return
    until=arr
    const from=point(leg.from),to=point(leg.to)
    if(leg.mode==='WALK'){
      if(walk||!Number.isFinite(leg.distance)||leg.distance>o.limit||leg.distance<0||(!path&&leg.distance>0))return
      if(leg.distance>0||dep!==arr)walk={from,to,meters:Math.ceil(leg.distance),seconds:arr-dep,path,kind:'street'}
      continue
    }
    const line=leg.route?.shortName,trip=id(leg.trip?.gtfsId)
    if(leg.mode!=='BUS'||!line||!from.id||!to.id||/^(10[1-9]|11[0-2])$/.test(line)||
       (o.accessible&&leg.trip?.wheelchairAccessible!=='POSSIBLE')||o.blocked?.some(b=>b.endsWith('/'+trip)))return
    const slack=rides.length?dep-rides.at(-1).arr-(walk?.seconds||0)-o.buffer:0
    if(slack<0)return
    rides.push({from,to,line,trip,route:id(leg.route.gtfsId),dep,arr,head:leg.headsign||to.name,
      stops:[from,...(leg.intermediatePlaces||[]).map(point),to],path,walk,slack,buffer:rides.length?o.buffer:0})
    walk=null
  }
  if(!rides.length||rides.length>o.changes+1)return
  const result=summarize(rides,walk,'OTP')
  if(o.arrive?result.arr>o.at:result.dep<o.at)return
  return result
}
export function parsePlans(plans,o){
  const list=[]
  for(const legs of plans){
    try{const p=parse(legs,o);if(p)list.push(p)}catch{ /* incomplete response */ }
  }
  return rank(list,o)
}
