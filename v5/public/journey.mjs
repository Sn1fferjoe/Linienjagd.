// One round per boarding. Reverse traversal uses arrival events and reversed
// transfer links, keeping public stop sequences and service-day IDs forward.
import {STEP, distance} from './v3/gtfs.mjs'
import {walks, minimum} from './v4/engine/transfers.mjs'
export const version='WPG-20261214-383cc9f6'
export const dateShift=(date,days)=>new Date(Date.parse(date+'T00:00Z')+days*86400000).toISOString().slice(0,10)
export function rank(plans,o){
  const score=p=>{
    const t=o.arrive?o.at-p.dep:p.arr-o.at
    switch(o.goal){
      case 'fast': return t
      case 'walk': return p.meters*100000+t
      case 'few': return p.transfers*100000+t
      case 'safe': return t+p.tight*1200+p.transfers*300
      default:return t+p.transfers*300+p.meters*1.35+p.tight*240
    }
  }
  plans.sort((a,b)=>score(a)-score(b)||a.duration-b.duration||a.meters-b.meters)
  const seen=new Set(),unique=[],later=[]
  for(const p of plans){
    // Skip extra boardings when another journey leaves as late, arrives
    // as early, and needs no more walking or tight transfers.
    if(unique.some(q=>q.dep>=p.dep&&q.arr<=p.arr&&q.transfers<=p.transfers&&
      q.meters<=p.meters&&q.tight<=p.tight))continue
    const key=p.rides.map(r=>r.route).join('>')
    if(!seen.has(key)){seen.add(key);unique.push(p);if(unique.length===5)break}
    else if(later.length<5&&!later.some(q=>q.rides[0].dep===p.rides[0].dep)&&!unique.some(q=>q.rides[0].dep===p.rides[0].dep))later.push(p)
  }
  return unique.concat(later).slice(0,5)
}
export function summarize(rides,exit,source='GTFS'){
  const dep=rides[0].dep-(rides[0].walk?.seconds||0),arr=rides.at(-1).arr+(exit?.seconds||0)
  return {rides,exit,dep,arr,duration:arr-dep,transfers:rides.length-1,source,
    meters:rides.reduce((s,r)=>s+(r.walk?.meters||0),exit?.meters||0),
    estimated:exit?.kind==='estimate'||rides.some(r=>r.walk?.kind==='estimate'),
    tight:rides.slice(1).filter(r=>r.slack<120).length}
}
function endpoints(n,p,o,last){
  if(p.id){
    const index=n.stopIDs.get(p.id)
    if(index==null)throw Error('Haltestelle nicht im Fahrplan.')
    return new Map([[index,null]])
  }
  const hits=new Map()
  if(o.estimate)for(const i of n.served){
    const s=n.stops[i],meters=Math.ceil(distance(p,s)*1.3)
    if(meters<=o.limit)hits.set(i,{kind:'estimate',meters,seconds:Math.ceil(meters*3.6/o.speed),from:last?s:p,to:last?p:s})
  }
  if(!hits.size)throw Error(o.estimate?'Kein Halt in Gehweite. Anderen Punkt oder längeren Fußweg wählen.':'Für Kartenpunkte und Adressen ist Fußwegrouting nötig. Alternativ Schätzungen erlauben.')
  return hits
}
function itinerary(n,node,o,finalWalk){
  const parts=[]
  for(let x=node;x?.run;x=x.prev)parts.push(x)
  if(!o.arrive)parts.reverse()
  const rides=parts.map(({run,i,j},k)=>{
    const {t,shift,day}=run,e=t.e,stops=[]
    for(let h=i;h<=j;h+=STEP)stops.push(n.stops[e[h]])
    const walk=(o.arrive?(k?parts[k-1].walk:finalWalk):parts[k].walk)||null
    const dep=e[i+2]+shift,arr=e[j+1]+shift
    return {dep,arr,line:t.route.name,route:t.route.id,head:t.head,trip:t.id,shape:t.shape,serviceDate:day.key,
      stops,from:stops[0],to:stops.at(-1),walk,accessible:t.accessible,sequence:[e[i+4],e[j+4]],buffer:k?o.buffer:0,slack:0}
  })
  for(let k=1;k<rides.length;k++){
    const r=rides[k]
    r.slack=r.dep-rides[k-1].arr-o.buffer-(r.walk?.seconds||0)
    if(r.slack<0)throw Error('Umstieg zu kurz.')
  }
  return summarize(rides,o.arrive?parts.at(-1).walk:finalWalk)
}
export function journeys(n,o){
  const reverse=!!o.arrive,sign=reverse?-1:1,step=sign*STEP
  if(o.date!==n.meta.date||!Number.isInteger(o.at)||o.at<0||o.at>=86400||
    !Number.isInteger(o.changes)||o.changes<0||o.changes>8||!(o.speed>=2&&o.speed<=6)||
    !(o.limit>=0&&o.limit<=1500)||!(o.buffer>=0&&o.buffer<=1800))throw Error('Einstellungen prüfen.')
  const a=endpoints(n,o.from,o,false),b=endpoints(n,o.to,o,true)
  const [starts,ends]=reverse?[b,a]:[a,b]
  const via=(o.via||[]).map(p=>n.stopIDs.get(p.id))
  if(via.length>4||via.some(i=>i==null))throw Error('Bis zu vier Zwischenhalte auswählen.')
  if(reverse)via.reverse()
  const goal=o.reorder?(1<<via.length)-1:via.length
  function progress(v,s){
    if(!o.reorder)return v+Number(via[v]===s)
    const ix=via.indexOf(s)
    return ix<0?v:v|(1<<ix)
  }
  const blocked=new Set(o.blocked||[])
  const span=6*3600
  const runs=n.runs.filter(({t,day,shift})=>
    t.route.mode==='bus'&&(!o.accessible||t.accessible)&&!blocked.has(day.key+'/'+t.id)&&
    t.e[2]+shift<=o.at+(reverse?0:span)&&t.e.at(-4)+shift>=o.at-(reverse?span:0))
  const transfers=walks(n,{...o,from:a.keys().next().value})
  const links=new Map()
  for(const row of transfers.values())for(const w of row.values()){
    const s=reverse?w.b:w.a
    if(!links.has(s))links.set(s,[])
    links.get(s).push({...w,from:n.stops[w.a],to:n.stops[w.b]})
  }
  const results=[],N=n.stops.length
  let ready=new Map()
  for(const [s,walk] of starts)ready.set(s+N*progress(0,s),{time:o.at+sign*(walk?.seconds||0),meters:walk?.meters||0,walk})
  function better(x,y){
    if(!y)return true
    const weight=o.goal==='walk'?15:o.goal==='fast'?0:1
    return sign*(x.time-y.time)+weight*(x.meters-y.meters)<0
  }
  for(let round=0;round<=o.changes&&ready.size;round++){
    const arrived=new Map()
    const states=[...new Set([...ready.keys()].map(key=>Math.floor(key/N)))]
    for(const run of runs){
      const {t,shift}=run,e=t.e
      const aboard=new Map()
      for(let j=reverse?e.length-STEP:0;j>=0&&j<e.length;j+=step){
        const s=e[j],alight=e[j+(reverse?2:1)]+shift,board=e[j+(reverse?1:2)]+shift
        if(sign*(alight-o.at)>span)break
        if(sign*(board-o.at)<0)continue
        if(aboard.size&&via.includes(s)){
          for(const [v,x] of [...aboard]){
            const w=progress(v,s)
            if(w!==v){aboard.delete(v);if(!aboard.has(w)||aboard.get(w).meters>x.meters)aboard.set(w,x)}
          }
        }
        if(e[j+3]&(reverse?1:2))for(const [v,x] of aboard){
          if(s===e[x.slot])continue
          const key=v*N+s,hit=v===goal&&ends.has(s)
          const next={run,i:reverse?j:x.slot,j:reverse?x.slot:j,time:alight,meters:x.meters,prev:x.prev,walk:x.walk}
          if(hit){
            const exit=ends.get(s)
            if(sign*(alight-o.at)+(exit?.seconds||0)<=span)
              results.push(itinerary(n,next,o,exit))
          }
          if(better(next,arrived.get(key)))arrived.set(key,next)
        }
        if(!(e[j+3]&(reverse?2:1)))continue
        for(const v of states){
          const z=ready.get(v*N+s)
          if(!z||z.prev?.run===run||sign*(board-z.time)<0)continue
          if(z.prev&&n.rules.size){
            const first=reverse?run:z.prev.run,last=reverse?z.prev.run:run
            const required=minimum(n,first,last,z.walk?.a??s,z.walk?.b??s,o.buffer,z.walk?.seconds)
            if(sign*(board-z.time)+o.buffer<required)continue
          }
          const w=progress(v,s),old=aboard.get(w)
          if(!old||z.meters<old.meters)aboard.set(w,{slot:j,meters:z.meters,prev:z.prev,walk:z.walk})
        }
      }
    }
    ready=new Map()
    if(round===o.changes)break
    for(const [key,prev] of arrived){
      const s=key%N,base=key-s
      const offer=(at,walk)=>{
        const x={prev,walk,time:prev.time+sign*(o.buffer+(walk?.seconds||0)),meters:prev.meters+(walk?.meters||0)}
        if(better(x,ready.get(base+at)))ready.set(base+at,x)
      }
      offer(s,null)
      for(const w of links.get(s)||[])offer(reverse?w.a:w.b,w)
    }
  }
  return rank(results.filter(p=>p.duration>0&&p.rides.every((r,i)=>!i||r.trip!==p.rides[i-1].trip||r.serviceDate!==p.rides[i-1].serviceDate)),o)
}
