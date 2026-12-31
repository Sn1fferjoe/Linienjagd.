export const defaults={speed:4,limit:800,buffer:3,lang:'de-DE',goal:'balanced',theme:'auto',hints:true}
export function validPrefs(p){
  return p!=null&&Object.getPrototypeOf(p)===Object.prototype&&Object.keys(p).length===Object.keys(defaults).length&&
    Object.keys(defaults).every(k=>Object.hasOwn(p,k))&&Number.isInteger(p.speed*2)&&typeof p.speed==='number'&&p.speed>=2&&p.speed<=6&&
    Number.isInteger(p.limit)&&p.limit>=50&&p.limit<=1500&&p.limit%50===0&&Number.isInteger(p.buffer)&&p.buffer>=0&&p.buffer<=15&&
    ['de-DE','en-CA'].includes(p.lang)&&['auto','dark','light'].includes(p.theme)&&typeof p.hints==='boolean'&&
    ['balanced','walk','few','safe','fast'].includes(p.goal)
}
export async function guest(method,data){
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('lj-assist',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('prefs')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('prefs','readwrite'),store=tx.objectStore('prefs')
    const r=method==='PUT'?store.put(data,'guest'):method==='DELETE'?store.delete('guest'):store.get('guest')
    tx.oncomplete=()=>{db.close();resolve(r.result)}
    tx.onabort=()=>{db.close();reject(tx.error)}
  })
}
