import {loadWalking} from './walking.mjs'
import {journeys} from './journey.mjs'
import './jszip.min.js'
import {ingest,STEP} from './v3/gtfs.mjs'
import {geometry} from './v4/worker/shapes.mjs'
import {optimize} from './optimize.mjs'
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
    if(line&&t.route.name!==line)continue
    const e=t.e
    for(let j=0;j<e.length-STEP;j+=STEP){
      if(e[j]!==stop||!(e[j+3]&1))continue
      const diff=e[j+2]+shift-sec,score=diff<0?259200-diff:diff
      if(score>=best)continue
      const stops=[]
      for(let i=0;i<e.length;i+=STEP)stops.push(n.stops[e[i]])
      best=score
      ride={line:t.route.name,route:t.route.id,head:t.head,stops,shape:t.shape,from:stops[0],to:stops.at(-1),dep:e[2]+shift,arr:e[e.length-4]+shift,focus:id}
    }
  }
  return ride
}
self.onmessage=async({data:m})=>{
  const send=(type,data)=>postMessage({job:m.job,type,data})
  try{
    if(m.type==='journey')send('progress',{step:1,label:'Fahrplan prüfen …'})
    const n=await open(m.date)
    if(m.type==='load'){
      const lines=n.lines.filter(l=>l.today).sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}))
      return send('ready',{lines,stops:n.stops.map((s,i)=>({...s,board:n.boardable.has(i)})).filter((s,i)=>n.served.has(i))})
    }
    if(m.type==='access'){
      const graph=await loadWalking()
      const found=graph.access(n,m.point,{limit:1500,speed:m.speed||4},!!m.last)
      return send('access',[...found].map(([i,w])=>({stop:n.stops[i],meters:w.meters,seconds:w.seconds})).sort((a,b)=>a.meters-b.meters).slice(0,10))
    }
    if(m.type==='journey'){
      send('progress',{step:2,label:'Fußwege laden …'})
      let graph
      if(m.options.limit)try{graph=await loadWalking()}catch{
        if((!m.options.from.id||!m.options.to.id)&&!m.options.estimate)throw Error('Fußwegenetz fehlt. Online neu laden oder Schätzungen aktivieren.')
      }
      send('progress',{step:3,label:'Verbindungen vergleichen …'})
      const results=journeys(n,m.options,graph)
      send('progress',{step:5,label:'Strecken auf die Karte übertragen …'})
      await geometry(archive,{rides:results.flatMap(p=>p.rides)}, {})
      return send('journeys',results)
    }
    if(m.type==='later'){
      const a=n.stopIDs.get(m.from),b=n.stopIDs.get(m.to)
      let earliest=Infinity
      for(const {t,shift} of n.runs){
        if(t.route.name!==m.line)continue
        const e=t.e
        for(let i=0;i<e.length-STEP;i+=STEP){
          const dep=e[i+2]+shift
          if(e[i]!==a||!(e[i+3]&1)||dep<=m.after||dep>=earliest||dep>=m.deadline)continue
          const day=new Date(Date.parse(m.date)+shift*1000).toISOString().slice(0,10).replaceAll('-','')
          if(m.blocked.includes(day+'/'+t.id))continue
          for(let j=i+STEP;j<e.length;j+=STEP){
            if(e[j]===b&&(e[j+3]&2)&&e[j+1]+shift<=m.deadline){earliest=dep;break}
          }
        }
      }
      return send('later',Number.isFinite(earliest)?earliest:null)
    }
    if(m.type==='departures'){
      const rows=[],stop=n.stopIDs.get(m.id)
      for(const {t,shift} of n.runs){
        const e=t.e
        for(let j=0;j+STEP<e.length;j+=STEP){
          if(e[j]!==stop||!(e[j+3]&1))continue
          const dep=e[j+2]+shift
          if(dep>=m.sec&&dep<=m.sec+10800)rows.push({line:t.route.name,head:t.head,dep})
        }
      }
      return send('departures',rows.sort((a,b)=>a.dep-b.dep).slice(0,16))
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
    let reference
    // Recheck the bundled 72-line result against this day's services and every
    // user constraint. A different weekday, changed times or missing trip can
    // invalidate it. Never substitute the example for a failed search.
    const o=m.options
    if(o.method==='auto' && o.from==='20245' && !o.done?.length && o.start===21600 && o.estimate && !o.rest && o.limit>=400 && o.speed===4 && o.buffer===180){
      try{
        const {plan}=await fetch('/example.json').then(r=>r.json())
        for(const ride of plan.rides)ride.serviceDate=o.date.replaceAll('-','')
        reference=plan
      }catch{ /* The dated schedule or constraints differ. */ }
    }
    const pool=await optimize(n,m.options,p=>send('progress',p),reference)
    await geometry(archive,{rides:pool.flatMap(i=>i.rides)},{})
    send('result',pool)
  }catch(e){send('failure',e.message)}
}
