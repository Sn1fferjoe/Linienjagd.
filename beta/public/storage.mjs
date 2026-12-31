let opened
function open(){return opened??=new Promise((resolve,reject)=>{
  const r=indexedDB.open('linienjagd-5',1)
  r.onupgradeneeded=()=>r.result.createObjectStore('tours')
  r.onerror=()=>reject(r.error)
  r.onsuccess=()=>resolve(r.result)
})}
async function transaction(use){
  const db=await open()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('tours','readwrite')
    const r=use(tx.objectStore('tours'))
    tx.oncomplete=()=>resolve(r?.result)
    tx.onabort=()=>reject(tx.error)
  })
}
export async function api(path,method='GET',body,profile){
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),path.startsWith('dep?')?4400:method==='GET'?9500:24000)
  let r
  try{r=await fetch('/api/'+path,{method,body,headers:{'X-LJ':'5',...(profile?{'X-LJ-Profile':profile}:{})},cache:'no-store',signal:controller.signal})}
  finally{clearTimeout(timer)}
  if(!r.ok)throw Object.assign(Error(({401:'Anmeldung prüfen.',409:'Andere Version vorhanden oder Cloud-Speicher voll.',413:'Zu groß für die Cloud. Bitte exportieren.'})[r.status]||'Cloud nicht erreichbar.'),{status:r.status})
  return r.json()
}
export function check(t){
  JSON.stringify(t,(key,v)=>{
    if(['__proto__','constructor','prototype'].includes(key)||/[<>]/.test(key)||typeof v==='string'&&(/[<>]/.test(v)||v.length>4096))throw Error('Ungültiger Text.')
    return v
  })
  const point=s=>s&&/^\d{4,6}$/.test(s.id)&&Number.isFinite(s.lat)&&Number.isFinite(s.lon)&&Math.abs(s.lat)<90&&Math.abs(s.lon)<180&&typeof s.name==='string'&&typeof s.id==='string'
  const endpoint=p=>p&&typeof p.name==='string'&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&p.lat>49.68&&p.lat<50.08&&p.lon> -97.5&&p.lon< -96.88&&(!p.id||/^\d{4,6}$/.test(p.id))
  if(t?.kind==='journey'){
    if(t.options?.from?.gps||t.options?.to?.gps)throw Error('Standort vor dem Speichern entfernen.')
    const o=t.options
    if(!o||!Number.isInteger(o.buffer)||o.buffer<0||o.buffer>1800||!Number.isInteger(o.changes)||o.changes<0||o.changes>6||
      !Number.isInteger(o.limit)||o.limit<0||o.limit>1500||!Number.isFinite(o.speed)||o.speed<2||o.speed>6||
      typeof o.estimate!=='boolean'||typeof o.arrive!=='boolean'||typeof o.accessible!=='boolean'||
      !endpoint(o.from)||!endpoint(o.to)||!Array.isArray(o.via)||o.via.length>4||!o.via.every(p=>endpoint(p)&&!p.gps)||
      !Number.isInteger(o.at)||o.at<0||o.at>=86400||!Array.isArray(o.blocked)||o.blocked.some(x=>typeof x!=='string')||
      !['balanced','safe','few','walk','fast'].includes(o.goal))throw Error('Ungültige Verbindung.')
  }
  if(t?.events&&(!Array.isArray(t.events)||t.events.some(e=>!e||typeof e.kind!=='string')))throw Error('Ungültiger Verlauf.')
  if(t?.schema!==5||typeof t.name!=='string'||!/^[-a-f0-9]{36}$/.test(t.id)||!Array.isArray(t.done)||t.done.some(d=>typeof d!=='string')||
  !Array.isArray(t.plan?.rides)||!t.plan.rides.length||t.plan.rides.length>500||!Array.isArray(t.options?.excluded)||!Array.isArray(t.options?.required)||
  !/^202[67]-\d\d-\d\d$/.test(t.options.date)||!Number.isInteger(t.options.start)||!Number.isInteger(t.options.duration)||
  t.plan.rides.some(r=>!point(r.from)||!point(r.to)||!Array.isArray(r.stops)||!r.stops.every(point)||typeof r.line!=='string'||typeof r.route!=='string'||!Number.isFinite(r.arr)||!Number.isFinite(r.dep)||(t.kind!=='journey'&&!Array.isArray(r.sequence))||r.walk&&(t.kind==='journey'?(!endpoint(r.walk.from)||!endpoint(r.walk.to)):(!point(r.walk.from)||!point(r.walk.to)))||r.path&&(!Array.isArray(r.path)||!r.path.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))))
  throw Error('Ungültige Challenge-Datei.')
  for(const ride of [...t.plan.rides,...(t.log||[]),...(t.prev?.plan?.rides||[])]){
    if(!point(ride.from)||!point(ride.to)||!Array.isArray(ride.stops)||!ride.stops.every(point)||
    !['dep','arr','slack','buffer'].every(k=>Number.isFinite(ride[k]))||
    !Number.isFinite(ride.pause||0)||ride.walk&&(!Number.isFinite(ride.walk.meters)||!Number.isFinite(ride.walk.seconds)))throw Error('Ungültige Fahrt.')
  }
  if(!Number.isSafeInteger(t.plan.meters)||!Number.isSafeInteger(t.plan.total)||t.plan.total>500||t.plan.total<1||
    t.done.length>500||!Array.isArray(t.log)||t.log.length>500||!Number.isSafeInteger(t.cursor)||t.cursor<0||t.cursor>t.plan.rides.length)throw Error('Ungültiger Fortschritt.')
  return t
}
export const compact=t=>JSON.stringify(t,(k,v)=>k==='path'?undefined:v)
export class Library{
  constructor(status){
    this.status=status
    this.scope='guest'
    this.items=new Map()
    this.queue=Promise.resolve()
  }
  key(id){return this.scope+':'+id}
  list(){return [...this.items.values()].filter(r=>!r.deleted).map(r=>r.tour).sort((a,b)=>b.updated-a.updated)}
  async load(scope){
    await this.queue
    this.scope=scope
    this.items.clear()
    for(const r of await transaction(s=>s.getAll()))if(r.scope===scope)this.items.set(r.tour.id,r)
  }
  save(t,deleted=false){
    t.updated=Date.now()
    const old=this.items.get(t.id)
    const rec={scope:this.scope,tour:structuredClone(t),dirty:true,rev:old?.rev||0,deleted}
    if(deleted&&this.scope==='guest'){
      this.items.delete(t.id)
      return transaction(s=>s.delete(this.key(t.id)))
    }
    if(deleted)rec.tour={id:t.id}
    this.items.set(t.id,rec)
    const task=transaction(s=>s.put(rec,this.key(t.id))).then(()=>{
      if(this.scope==='guest')this.status('Auf diesem Gerät gespeichert')
      else{this.status('Lokal gespeichert');this.sync()}
    }).catch(()=>this.status('Nicht gespeichert · JSON exportieren!'))
    return task
  }
  sync(){
    if(this.scope==='guest')return Promise.resolve()
    this.queue=this.queue.then(()=>this.merge()).catch(e=>this.status(e.status===401?'Lokal · erneut anmelden':e.status?e.message:'Lokal · Sync ausstehend'))
    return this.queue
  }
  async merge(){
    const {profile}=await api('account')
    if(profile!==this.scope)throw Object.assign(Error(),{status:401})
    const all=await api('tours','GET',undefined,profile),remote=new Map(all.map(r=>[r.id,r]))
    for(const [id,r] of [...this.items]){
      if(!r.dirty)continue
      const rev=remote.get(id)?.rev||0
      if(rev!==r.rev){
        if(!r.deleted){
          const copy={...r.tour,name:r.tour.name+' (lokale Kopie)',id:crypto.randomUUID()}
          await this.save(copy)
        }
        if(this.items.get(id)===r){this.items.delete(id);await transaction(s=>s.delete(this.key(id)))}
        this.status('Konflikt · Versionen getrennt')
        continue
      }
      if(!r.deleted||rev){
        const out=await api('tours/'+id+'?rev='+rev,r.deleted?'DELETE':'PUT',r.deleted?undefined:compact(r.tour),profile)
        const current=this.items.get(id)
        current.rev=out.rev
        remote.delete(id)
        if(current!==r){await transaction(s=>s.put(current,this.key(id)));continue}
      }
      r.dirty=false
      if(r.deleted){this.items.delete(id);await transaction(s=>s.delete(this.key(id)))}
      else await transaction(s=>s.put(r,this.key(id)))
    }
    for(const [id,m] of remote){
      if(this.items.get(id)?.dirty||this.items.get(id)?.rev===m.rev)continue
      if(m.deleted){this.items.delete(id);await transaction(s=>s.delete(this.key(id)));continue}
      const {tour,rev}=await api('tours/'+id,'GET',undefined,profile)
      if(this.items.get(id)?.dirty)continue
      const r={scope:this.scope,tour:check(tour),rev,dirty:false}
      this.items.set(id,r)
      await transaction(s=>s.put(r,this.key(id)))
    }
    this.status('Synchronisiert')
  }
  async clearProfile(){
    await this.queue
    const ids=[...this.items.keys()]
    await transaction(s=>{for(const id of ids)s.delete(this.key(id))})
    this.items.clear()
  }
}
