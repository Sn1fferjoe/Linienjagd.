import {routing} from './routing.mjs'
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),x=>x.toString(16).padStart(2,'0')).join('')
async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
}
const json=(value,status=200,headers={})=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...headers}})
const cookie=(token,age=2592000)=>({'Set-Cookie':'__Host-lj5='+token+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age='+age})
async function account(request,env,url){
  const db=env.DB,method=request.method,path=url.pathname.slice(5),now=Date.now()
  if(method!=='GET' && (request.headers.get('Origin')!==url.origin||request.headers.get('X-LJ')!=='5'))return json({},403)
  const raw=request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-lj5=([0-9a-f]{48})(?:;|$)/)?.[1]
  const sid=raw?await digest(raw):''
  const q=(sql,...args)=>db.prepare(sql).bind(...args)
  const user=sid?await q('SELECT owner FROM sessions WHERE id=? AND expires>?',sid,now).first('owner'):null
  if(method==='GET'&&path==='account')return json({signedIn:!!user,profile:user?.slice(0,10)})
  if(method==='POST'&&path==='logout'){
    await q('DELETE FROM sessions WHERE id=?',sid).run()
    return json({},200,cookie('',0))
  }
  if(method==='POST'&&['create','login'].includes(path)){
    if(user)return json({},409)
    if(Number(request.headers.get('Content-Length'))>256)return json({},413)
    const code=path==='create'?random():await request.text()
    if(!/^[0-9a-f]{48}$/.test(code))return json({},401)
    const id=await digest('account/'+code), token=random()
    if(path==='login'&&!await q('SELECT id FROM accounts WHERE id=?',id).first())return json({},401)
    const jobs=[q('DELETE FROM sessions WHERE expires<=?',now)]
    if(path==='create')jobs.push(q('INSERT INTO accounts(id,created) VALUES(?,?)',id,now))
    jobs.push(q('INSERT INTO sessions VALUES(?,?,?)',await digest(token),id,now+2592000000))
    await db.batch(jobs)
    return json({profile:id.slice(0,10),code:path==='create'?code:undefined},200,cookie(token))
  }
  if(!user)return json({},401)
  if(path==='account'&&method==='DELETE'){
    await q('DELETE FROM accounts WHERE id=?',user).run()
    return json({},200,cookie('',0))
  }
  if(path==='tours'&&method==='GET')
    return json((await q('SELECT id,rev,updated,data IS NULL AS deleted FROM tours WHERE owner=?',user).all()).results)
  const id=path.match(/^tours\/([a-f0-9-]{36})$/)?.[1]
  if(!id)return json({},404)
  if(method==='GET'){
    const row=await q('SELECT data,rev FROM tours WHERE owner=? AND id=?',user,id).first()
    return row?.data?json({rev:row.rev,tour:JSON.parse(row.data)}):json({},404)
  }
  if(method!=='PUT'&&method!=='DELETE')return json({},405)
  const rev=Number(url.searchParams.get('rev'))
  if(!Number.isSafeInteger(rev)||rev<0)return json({},400)
  let data=null
  if(method==='PUT'){
    if(Number(request.headers.get('Content-Length'))>1400000)return json({},413)
    const bytes=await request.arrayBuffer()
    if(bytes.byteLength>1400000)return json({},413)
    data=new TextDecoder().decode(bytes)
    let tour
    try{tour=JSON.parse(data)}catch{return json({},400)}
    if(tour?.id!==id||tour.schema!==5||!Array.isArray(tour.done)||!Array.isArray(tour.plan?.rides))return json({},400)
  }
  const r=rev===0&&data!==null?
    await q('INSERT OR IGNORE INTO tours SELECT ?,?,1,?,? WHERE (SELECT COUNT(*) FROM tours WHERE owner=? AND data IS NOT NULL)<50',user,id,data,now,user).run():
    await q('UPDATE tours SET rev=rev+1,data=?,updated=? WHERE owner=? AND id=? AND rev=? AND data IS NOT NULL',data,now,user,id,rev).run()
  return r.meta.changes?json({rev:rev+1}):json({error:'Versionskonflikt oder Speicher voll'},409)
}
export default {
  async fetch(request,env){
    const url=new URL(request.url),p=url.pathname
    if(p.startsWith('/api/')&&env.RATE){
      const category=['/api/login','/api/create'].includes(p)?'account':'app'
      const {success}=await env.RATE.limit({key:category+':'+(request.headers.get('CF-Connecting-IP')||'local')})
      if(!success)return json({error:'Zu viele Anfragen. Bitte kurz warten.'},429)
    }
    if(p==='/api/route'||p==='/api/address')return routing(request,env,json)
    const params={'/api/dep':['stop'],'/api/near':['lat','lon'],'/api/find':['q']}[p]
    if(params&&request.method==='GET'){
      const target=new URL(p,'https://linienjagd-live.timfreund1003.workers.dev')
      for(const key of params)target.searchParams.set(key,url.searchParams.get(key)||'')
      try{
        const response=await env.LIVE.fetch(new Request(target))
        if(response.ok&&response.headers.get('content-type')?.includes('application/json'))return json(await response.json())
      }catch{}
      return json({error:'Live-Daten nicht verfügbar'},502)
    }
    if(p.startsWith('/api/')){
      try{return await account(request,env,url)}catch{return json({error:'Speichern fehlgeschlagen'},503)}
    }
    if(p==='/live'||p==='/live/')return Response.redirect(new URL('/#live',url),302)
    const response=await env.ASSETS.fetch(request)
    const h=new Headers(response.headers)
    h.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; font-src 'self' data:; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    h.set('X-Content-Type-Options','nosniff')
    h.set('Referrer-Policy','strict-origin-when-cross-origin')
    h.set('Permissions-Policy','camera=(), microphone=(), geolocation=(self)')
    if(p.endsWith('.mjs'))h.set('Content-Type','text/javascript; charset=utf-8')
    if(p==='/'||p.endsWith('.js')||p.endsWith('.mjs'))h.set('Cache-Control','no-cache')
    return new Response(response.body,{status:response.status,headers:h})
  }
}
