// Compact, offline Winnipeg pedestrian graph. Loaded only in the planner worker.
import {distance} from './v3/gtfs.mjs'
let network
export async function loadWalking(){
  if(network)return network
  const parts=await Promise.all(Array.from({length:2},async(_,i)=>{
    const r=await fetch('/walk-'+i+'.bin')
    if(!r.ok)throw Error('Fußwegenetz fehlt')
    return r.arrayBuffer()
  }))
  const bytes=await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  return network=decodeWalk(new Uint8Array(bytes))
}
export function decodeWalk(bytes){
  if(String.fromCharCode(...bytes.slice(0,4))!=='LJ42')throw Error('Netzformat')
  let pos=4
  function read(){
    let x=0,bits=0,b
    do{
      if(pos>=bytes.length||bits>28)throw Error('Kartendaten unvollständig')
      b=bytes[pos++];x|=(b&127)<<bits;bits+=7
    }while(b&128)
    return x
  }
  const delta=()=>{const x=read();return (x>>>1)^-(x&1)}
  const n=read(),m=read(),count=read()
  if(n>1500000||m>2000000||count>15000)throw Error('Netzgröße')
  const lat=new Int32Array(n),lon=new Int32Array(n)
  const head=new Int32Array(n).fill(-1),next=new Int32Array(m*2),to=new Int32Array(m*2),cost=new Float32Array(m*2),kind=new Uint8Array(m)
  const point=i=>[lat[i]/1e6,lon[i]/1e6]
  for(let i=0,y=0,x=0;i<n;i++){lat[i]=y+=delta();lon[i]=x+=delta()}
  function add(i,a,b,d){next[i]=head[a];head[a]=i;to[i]=b;cost[i]=d}
  for(let i=0,last=0;i<m;i++){
    const a=last+delta(),b=a+delta()
    last=b;kind[i]=read()
    const d=Math.hypot((lat[b]-lat[a])*.111195,(lon[b]-lon[a])*.07164)
    add(i*2,a,b,d);add(i*2+1,b,a,d)
  }
  const stops=new Map(),transfers=new Map()
  for(let i=0;i<count;i++){
    const id=String(read())
    stops.set(id,{node:read(),gap:read()})
    transfers.set(id,[])
  }
  for(const [id,row] of transfers){
    for(let k=read();k>0;k--){
      const other=String(read()),meters=read()
      row.push([other,meters]);transfers.get(other).push([id,meters])
    }
  }
  if(pos!==bytes.length)throw Error('Netz inkonsistent')
  // Project only onto a nearby segment, with preference for mapped sidewalks.
  function snap(p){
    if(p.id){
      const s=stops.get(p.id)
      return s&&{coords:point(s.node),gap:s.gap,seeds:[[s.node,s.gap]]}
    }
    const y=p.lat*1e6,x=p.lon*1e6
    let best=125,hit
    for(let i=0;i<m;i++){
      const a=to[2*i+1],b=to[2*i]
      if(y<Math.min(lat[a],lat[b])-1150||y>Math.max(lat[a],lat[b])+1150||x<Math.min(lon[a],lon[b])-1800||x>Math.max(lon[a],lon[b])+1800)continue
      const dy=(lat[b]-lat[a])*.111195,dx=(lon[b]-lon[a])*.07164,d=cost[2*i]
      const t=Math.max(0,Math.min(1,((y-lat[a])*.111195*dy+(x-lon[a])*.07164*dx)/(d*d)))
      const u=lat[a]+t*(lat[b]-lat[a]),v=lon[a]+t*(lon[b]-lon[a])
      const gap=Math.hypot((y-u)*.111195,(x-v)*.07164),score=gap+kind[i]*12
      if(score>=best)continue
      hit={coords:[u/1e6,v/1e6],gap,seeds:[[a,gap+d*t],[b,gap+d*(1-t)]]}
      best=score
    }
    return hit
  }
  // Bounded Dijkstra. Only nearby stops can be reached within the walk budget.
  function flood(p,limit){
    const hit=snap(p)
    if(!hit)return
    const best=new Map(),prev=new Map(),queue=[]
    function offer(u,d,before){
      if(d>limit||best.get(u)<=d)return
      best.set(u,d);prev.set(u,before)
      let i=queue.length
      while(i>0&&queue[(i-1)>>1][0]>d){queue[i]=queue[(i-1)>>1];i=(i-1)>>1}
      queue[i]=[d,u]
    }
    for(const [i,d] of hit.seeds)offer(i,d,-1)
    while(queue.length){
      const [d,u]=queue[0],tail=queue.pop()
      if(queue.length){
        let i=0
        while(i*2+1<queue.length){
          let j=i*2+1
          if(queue[j+1]?.[0]<queue[j][0])j++
          if(queue[j][0]>=tail[0])break
          queue[i]=queue[j];i=j
        }
        queue[i]=tail
      }
      if(d!==best.get(u))continue
      for(let e=head[u];e!==-1;e=next[e])offer(to[e],d+cost[e],u)
    }
    return (s,speed,last=false)=>{
      const end=stops.get(s.id)
      if(!end||!best.has(end.node))return
      const meters=Math.ceil(best.get(end.node)+end.gap-0.0001)
      if(meters>limit)return
      const path=[]
      for(let u=end.node;u!==-1;u=prev.get(u))path.push(point(u))
      path.push(hit.coords)
      if(!last)path.reverse()
      return {kind:'street',from:last?s:p,to:last?p:s,path,meters,seconds:Math.ceil(meters*3.6/speed),
        access:Math.ceil(hit.gap+end.gap),firstGap:Math.ceil(last?end.gap:hit.gap),lastGap:Math.ceil(last?hit.gap:end.gap)}
    }
  }
  function access(n,p,o,last){
    const routes=new Map(),walk=flood(p,o.limit)
    if(walk)for(const i of n.served){
      const s=n.stops[i]
      if(!last&&!n.boardable.has(i)||distance(p,s)>o.limit+5)continue
      const w=walk(s,o.speed,last)
      if(w)routes.set(i,w)
    }
    return routes
  }
  function connect(n,o,links){
    for(const [id,row] of transfers){
      const a=n.stopIDs.get(id)
      if(!n.served.has(a))continue
      for(const [target,meters] of row){
        if(meters>o.limit)continue
        const b=n.stopIDs.get(target)
        if(!n.boardable.has(b))continue
        if(!links.has(a))links.set(a,new Map())
        const map=links.get(a),old=map.get(b)
        if(!old||old.kind==='estimate')map.set(b,{kind:'street',a,b,meters,seconds:Math.ceil(meters*3.6/o.speed)})
      }
    }
  }
  function paths(plans,o){
    for(const p of plans)for(const r of p.rides){
      const w=r.walk
      if(!w||w.kind!=='street'||w.path)continue
      const real=flood(w.from,w.meters+1)?.(w.to,o.speed)
      if(!real||Math.abs(real.meters-w.meters)>1)throw Error('Fußweg konnte nicht bestätigt werden.')
      Object.assign(w,{path:real.path,access:real.access,firstGap:real.firstGap,lastGap:real.lastGap})
    }
  }
  return {access,connect,paths,stops,transfers}
}
