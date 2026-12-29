import './jszip.min.js'
import {ingest,STEP} from './v3/gtfs.mjs'
import {geometry} from './v4/worker/shapes.mjs'
import {optimize,compare} from './optimize.mjs'
import {audit} from './v4/engine/replay.mjs'
let archive, network
async function open(date) {
  if(network?.meta.date===date)return network
  if(!archive){
    const parts=await Promise.all([0,1,2].map(async i=>{
      const r=await fetch('/gtfs-0'+i+'.bin')
      if(!r.ok)throw Error('Fahrplan fehlt. Bitte online neu laden.')
      return r.arrayBuffer()
    }))
    const bytes=await new Blob(parts).arrayBuffer()
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
    if(hash!=='383cc9f6c3932f06266db1e001a567edd2fce4757be5b6c5fe3d9a637183ac90')throw Error('Fahrplan unvollständig. Bitte neu laden.')
    archive=await self.JSZip.loadAsync(bytes)
  }
  return network=await ingest(archive,date)
}
function variant(n,id,line,sec) {
  const stop=n.stopIDs.get(id)
  let best=Infinity,ride
  for(const {t,shift} of n.runs){
    if((line&&t.route.name!==line)||shift!==0)continue
    const e=t.e
    for(let j=0;j<e.length-STEP;j+=STEP){
      if(e[j]!==stop||!(e[j+3]&1))continue
      const diff=e[j+2]-sec,score=diff<0?86400-diff:diff
      if(score>=best)continue
      const stops=[]
      for(let i=0;i<e.length;i+=STEP)stops.push(n.stops[e[i]])
      best=score
      ride={line:t.route.name,route:t.route.id,head:t.head,stops,shape:t.shape,from:stops[0],to:stops.at(-1),dep:e[2],arr:e[e.length-4],focus:id}
    }
  }
  return ride
}
self.onmessage=async({data:m})=>{
  const send=(type,data)=>postMessage({job:m.job,type,data})
  try{
    const n=await open(m.date)
    if(m.type==='load'){
      const lines=n.lines.filter(l=>l.today).sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}))
      return send('ready',{lines,stops:n.stops.map((s,i)=>({...s,board:n.boardable.has(i)})).filter((s,i)=>n.served.has(i))})
    }
    if(m.type==='variant'){
      const ride=variant(n,m.id,m.line,m.sec)
      if(!ride)throw Error('Keine passende Fahrt an diesem Halt im Fahrplan.')
      await geometry(archive,{rides:[ride]}, {})
      return send('variant',ride)
    }
    if(m.type==='path'){
      const result=m.verify?audit(n,m.options,m.plan):m.plan
      await geometry(archive,result,{})
      return send('path',result)
    }
    const pool=await optimize(n,m.options,p=>send('progress',p))
    // Recheck the bundled 72-line result against this day's services and every
    // user constraint. A different weekday, changed times or missing trip can
    // invalidate it. Never substitute the example for a failed search.
    const o=m.options
    if(o.method==='auto' && o.from==='20245' && !o.done?.length && o.start===21600 && o.estimate && !o.rest && o.limit>=400 && o.speed===4 && o.buffer===180){
      try{
        const {plan}=await fetch('/example.json').then(r=>r.json())
        for(const ride of plan.rides)ride.serviceDate=o.date.replaceAll('-','')
        const candidate=audit(n,o,plan)
        candidate.method='Referenz · geprüft'
        if(!pool.some(r=>r.coverage===candidate.coverage&&r.duration===candidate.duration&&r.meters===candidate.meters))pool.push(candidate)
        pool.sort((a,b)=>compare(a,b,o.goal));pool.splice(3)
      }catch{ /* The dated schedule or constraints differ. */ }
    }
    await geometry(archive,{rides:pool.flatMap(i=>i.rides)},{})
    send('result',pool)
  }catch(e){send('failure',e.message)}
}
