export const cities=[
  {id:'wpg',name:'Winnipeg',zone:'Etc/GMT+5',agencyZone:'America/Winnipeg',first:'2026-12-13',last:'2027-04-10',modes:['bus'],live:true,challenge:true},
  {id:'ber',name:'Berlin',zone:'Europe/Berlin',first:'2026-12-23',last:'2027-04-10',modes:['100','U2','U5','M4','S7'],live:false,challenge:false}
]
export function dayFor(city,date=new Date()){
  return date.toLocaleDateString('sv-SE',{timeZone:city.zone})
}
export function dateFor(city,day){
  const today=dayFor(city)
  const date=day==='tomorrow'?new Date(Date.parse(today)+86400000).toISOString().slice(0,10):!day||day==='today'?today:day
  if(date<city.first||date>city.last||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)
    throw Error('Fahrplan '+city.name+' · '+city.first+' – '+city.last)
  return date
}
let berlin
export async function berlinData(){
  if(berlin)return berlin
  const r=await fetch('/berlin.b64')
  if(!r.ok)throw Error('Berlin-Fahrplan nicht geladen.')
  const bytes=Uint8Array.from(atob(await r.text()),c=>c.charCodeAt(0))
  const data=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
  return berlin=data
}
const clean=s=>s.toLowerCase().replace(/hauptbahnhof/g,'hbf').replace(/straße|strasse/g,'str').replace(/[.()]/g,'')
export function stations(data,text){
  const q=clean(text)
  return [...new Set(data.names)].filter(n=>clean(n).includes(q)).sort((a,b)=>Number(b.includes('Berlin'))-Number(a.includes('Berlin'))||a.length-b.length).slice(0,18).map(name=>({name}))
}
// Earliest arrival per boarding platform and round. Only use published VBB
// transfer edges. Keep each trip pattern intact, including its boarding rules.
export function berlinTrips(data,from,to,date,start,buffer,changes=3){
  if(from===to)throw Error('Unterschiedliche Halte wählen.')
  const day=(Date.parse(date)-Date.parse(data.first))/86400000
  const paths=[],edges=new Map(),runs=[]
  for(const [a,b,seconds] of data.links){
    if(!edges.has(a))edges.set(a,[])
    edges.get(a).push([b,seconds])
  }
  for(const [line,days,pattern,times] of data.patterns){
    for(const shift of [-1,0,1]){
      if(days[day+shift]!=='1')continue
      const delta=shift*86400
      if(times.at(-1)+delta+pattern.at(-1)[1]<start||times[0]+delta>start+21600)continue
      runs.push({line,pattern,times,delta})
    }
  }
  let ready=new Map()
  data.names.forEach((n,i)=>{if(n===from)ready.set(i,{at:start,path:[]})})
  for(let round=0;round<=changes&&ready.size;round++){
    const next=new Map()
    let best
    for(const {line,pattern,times,delta} of runs){
      let ride
      for(const [i,arr,dep,noPick,noDrop] of pattern){
        if(ride&&!noDrop){
          const at=ride.base+arr
          if(at>start+21600)break
          const path=[...ride.prev,{from:ride.from,to:data.names[i],line,dep:ride.dep,arr:at}]
          if(data.names[i]===to&&(!best||best.at>at))best={at,path}
          for(const [target,min] of edges.get(i)||[]){
            const time=at+Math.max(buffer*60,min)
            if(time<(next.get(target)?.at??Infinity))next.set(target,{at:time,path})
          }
        }
        const label=ready.get(i)
        if(noPick||!label)continue
        const t=times.find(v=>v+delta+dep>=label.at)
        if(t!==undefined&&(!ride||t+delta<ride.base))ride={base:t+delta,dep:t+delta+dep,from:data.names[i],prev:label.path}
      }
    }
    if(best&&(!paths.length||best.at<paths.at(-1).at))paths.push(best)
    ready=next
  }
  return paths.reverse().map(p=>p.path)
}
