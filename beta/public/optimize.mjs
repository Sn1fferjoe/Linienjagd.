import {solve} from './v4/engine/scan.mjs'
import {options} from './v4/core/request.mjs'
import {prepare} from './v4/engine/index.mjs'
import {replay,audit} from './v4/engine/replay.mjs'
import {STEP} from './v3/gtfs.mjs'

export function penalty(r,goal) {
  const risk=r.rides.slice(1).filter(x=>x.slack<120).length
  return ({walk:r.meters,safe:risk,fast:r.duration,balanced:r.duration+r.transfers*240+r.meters*1.2+risk*180})[goal]??r.transfers
}
export function compare(a,b,goal){
  return b.coverage-a.coverage||penalty(a,goal)-penalty(b,goal)||a.duration-b.duration||a.meters-b.meters||a.transfers-b.transfers
}
// Small neighborhoods: enumerate feasible scheduled continuations in order of
// optimistic completion time. Zero travel between rides is a lower bound.
// Unbounded branching on big networks would compete with the main search.
function small(n,o,until,offer){
  if(n.rules.size||o.rest||o.runs.length>280||o.active.size-o.completed.size>9)return
  const {links}=prepare(n,o), departures=new Map()
  for(const run of o.runs){
    const e=run.t.e
    for(let i=0;i+STEP<e.length;i+=STEP){
      if(!(e[i+3]&1)||e[i+2]+run.shift<o.start)continue
      if(!departures.has(e[i]))departures.set(e[i],[])
      departures.get(e[i]).push({run,i})
    }
  }
  const q=[{at:o.from,t:o.start,legs:[],seen:o.completed,f:o.start}]
  let top=null,expanded=0
  while(q.length && q.length<5000 && performance.now()<until){
    q.sort((a,b)=>b.f-a.f)
    const v=q.pop()
    if(top?.coverage===o.active.size && o.goal==='fast' && v.f>o.start+top.duration)break
    if(v.legs.length && (!o.to&&o.to!==0||v.at===o.to)&&[...o.required].every(id=>v.seen.has(id)) && (!top||v.seen.size>=top.coverage)){
      const path=replay(n,o,links,v.legs)
      if(!top||compare(path,top,o.goal)<0){top=path;offer(path,'A*')}
    }
    for(const w of [{b:v.at,seconds:0},...(links.get(v.at)?.values()||[])]){
      for(const {run,i} of departures.get(w.b)||[]){
        if(run===v.legs.at(-1)?.run)continue
        const e=run.t.e,dep=e[i+2]+run.shift
        if(dep<v.t+w.seconds+(v.legs.length?o.buffer:0)||dep>o.end) continue
        const seen=new Set(v.seen).add(run.t.route.id)
        for(let j=i+STEP;j<e.length;j+=STEP){
          const t=e[j+1]+run.shift
          if(t>o.end)break
          if(e[j]===e[i]||!(e[j+3]&2)||t-dep<(o.minRide||0))continue
          if(++expanded>20000||performance.now()>=until||q.length>=5000)return
          q.push({at:e[j],t,seen,legs:v.legs.concat({run,begin:i,finish:j}),f:t+(o.active.size-seen.size)*(o.buffer+(o.minRide||0))})
        }
      }
    }
  }
}
export async function optimize(n,input,report=()=>{},reference=null){
  const pool=[],o=options(n,input),start=performance.now(),all=input.method==='auto'
  const methods=all?['E1','E0','E2']:[input.method||'E2']
  let checked=0
  const offer=(r,method)=>{
    const key=r.rides.map(t=>t.serviceDate+'/'+t.trip+'/'+t.sequence).join('|')
    if(pool.some(x=>x.key===key))return
    if(pool.length===3 && compare(pool.at(-1),r,o.goal)<=0)return
    const verified=audit(n,input,r)
    checked++
    pool.push({...verified,key,method})
    pool.sort((a,b)=>compare(a,b,o.goal))
    if(pool.length>3)pool.pop()
    const {key:firstKey,...best}=pool[0]
    report({method,best:best.coverage,total:o.active.size,checked,...(firstKey===key?{candidate:best}:{})})
  }
  // An eligible reference only enters the pool after the same replay as a fresh result.
  if(reference&&all){
    try{offer(reference,'Referenz · geprüft')}catch{ /* different schedule or filters */ }
  }
  if(all)small(n,o,start+o.ms*.05,offer)
  for(const [k,method] of methods.entries()){
    const ms=Math.max(100,Math.round(o.ms*(all?[.32,.29,.39][k]:1)))
    const progress=p=>report({method,best:pool[0]?.coverage||0,total:o.active.size,checked,pass:p?.pass,scans:p?.scans})
    progress()
    const started=performance.now()
    const run=await solve(n,{...input,ms},{strategy:method,greedy:all&&method==='E1'&&o.ms>=8000,width:input.width||4,onProgress:progress,onAlternative:r=>offer(r,method)})
    for(const r of run.candidates)offer(r,method)
    report({method,total:o.active.size,best:pool[0]?.coverage||0,checked,run:{best:Math.max(0,...run.candidates.map(r=>r.coverage)),ms:performance.now()-started}})
  }
  if(!pool.length)throw Error('Keine passende Fahrt gefunden. Prüfe Zeitfenster, Ziel und Pflichtlinien.')
  return pool.map(({key,...r})=>r)
}
