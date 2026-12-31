import {validPrefs} from './public/preferences.mjs'
import {cities,dayFor} from './public/cities.mjs'
import {privateInput} from './intent.mjs'
import {proposalStream} from './assist-stream.mjs'
import {interpret} from './ai.mjs'
import {check} from './storage.mjs'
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
  // A second tab may have changed the session since this tab loaded.
  // Keep old clients working while rejecting stale scopes on updated clients.
  const expected=request.headers.get('X-LJ-Profile')
  if(expected!==null&&expected!==user?.slice(0,32))return json({},401)
  if(method==='GET'&&path==='account')return json({signedIn:!!user,profile:user?.slice(0,32)})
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
    return json({profile:id.slice(0,32),code:path==='create'?code:undefined},200,cookie(token))
  }
  if(!user)return json({},401)
  if(path==='preferences'){
    if(expected!==user.slice(0,32))return json({},401)
    if(method==='GET'){
      const row=await q('SELECT data,rev FROM preferences WHERE owner=?',user).first()
      return json({rev:row?.rev||0,data:row?.data?JSON.parse(row.data):null})
    }
    if(!['PUT','DELETE'].includes(method))return json({},405)
    const rev=Number(url.searchParams.get('rev'))
    if(!url.searchParams.has('rev')||!Number.isSafeInteger(rev)||rev<0)return json({},400)
    let data=null
    if(method==='PUT'){
      try{data=await request.json()}catch{return json({},400)}
      if(!validPrefs(data))return json({},400)
      data=JSON.stringify(data)
    }
    const result=rev===0?await q('INSERT OR IGNORE INTO preferences VALUES(?,1,?)',user,data).run():
      await q('UPDATE preferences SET rev=rev+1,data=? WHERE owner=? AND rev=?',data,user,rev).run()
    return result.meta.changes?json({rev:rev+1}):json({},409)
  }
  if(path==='account'&&method==='DELETE'){
    await db.batch([q('DELETE FROM preferences WHERE owner=?',user),q('DELETE FROM sessions WHERE owner=?',user),q('DELETE FROM tours WHERE owner=?',user),q('DELETE FROM accounts WHERE id=?',user)])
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
  if(!url.searchParams.has('rev')||!Number.isSafeInteger(rev)||rev<0)return json({},400)
  let data=null
  if(method==='PUT'){
    if(Number(request.headers.get('Content-Length'))>750000)return json({},413)
    const bytes=await request.arrayBuffer()
    if(bytes.byteLength>750000)return json({},413)
    data=new TextDecoder().decode(bytes)
    let tour
    try{tour=JSON.parse(data)}catch{return json({},400)}
    try{check(tour)}catch{return json({},400)}
    if(tour?.id!==id||tour.schema!==5||!Array.isArray(tour.done)||!Array.isArray(tour.plan?.rides))return json({},400)
  }
  const r=rev===0&&data!==null?
    await q('INSERT OR IGNORE INTO tours SELECT ?,?,1,?,? WHERE (SELECT COUNT(*) FROM tours WHERE owner=? AND data IS NOT NULL)<50',user,id,data,now,user).run():
    await q('UPDATE tours SET rev=rev+1,data=?,updated=? WHERE owner=? AND id=? AND rev=? AND data IS NOT NULL',data,now,user,id,rev).run()
  return r.meta.changes?json({rev:rev+1}):json({error:'Versionskonflikt oder Speicher voll'},409)
}
export default {
  async fetch(request,env,agent=null){
    const url=new URL(request.url),p=url.pathname

    if(p==='/api/health'&&request.method==='GET')return json({release:'5.1.0',city:'Winnipeg'})
    const session=p.match(/^\/agents\/assist\/([a-f0-9]{48})$/)?.[1]
    if(session||p.startsWith('/api/')){
      if(request.headers.get('X-LJ')!=='5'||(request.headers.has('Sec-Fetch-Site')&&request.headers.get('Sec-Fetch-Site')!=='same-origin')||
         (request.method!=='GET'&&request.headers.get('Origin')!==url.origin))return json({},403)
      const auth=['/api/create','/api/login'].includes(p)
      const rate=auth?env.AUTH:session||p==='/api/ai'?env.AIRATE:env.RATE
      try{
        if(!(await rate.limit({key:request.headers.get('CF-Connecting-IP')||'unknown'})).success)
          return json({},429,{'Retry-After':'60'})
      }catch{return json({},503)}
      if(request.body){
        const max=p.startsWith('/api/tours/')?750000:auth?256:2048
        const len=Number(request.headers.get('content-length'))
        if(!request.headers.has('content-length')||!Number.isSafeInteger(len)||len>max)return json({},413)
      }
      if(p==='/api/transit/cities'&&request.method==='GET')return json(cities)
      if(p==='/api/transit/health'&&request.method==='GET')return json(cities.map(c=>({id:c.id,inCalendar:c.first<=dayFor(c)&&dayFor(c)<=c.last,liveConfigured:c.live&&!!env.LIVE})))
      if(session||p==='/api/assist/session'){
        if(request.method!=='POST')return json({},405)
        if(request.headers.get('X-LJ-Consent')!=='interpret')return json({},403)
        try{
          const now=Date.now(),q=(sql,...args)=>env.DB.prepare(sql).bind(...args)
          if(!session){
            const id=random(),expires=now+900000
            await env.DB.batch([q('DELETE FROM assist_sessions WHERE expires<=?',now),q('INSERT INTO assist_sessions VALUES(?,?)',await digest(id),expires)])
            return json({id,expires})
          }
          const name=await digest(session)
          if(!await q('SELECT id FROM assist_sessions WHERE id=? AND expires>?',name,now).first())return json({},401)
          const text=await request.text()
          if(privateInput(text))return json({},422)
          return typeof agent==='function'?await agent(name,text):proposalStream(text,env)
        }catch{return json({},503)}
      }
      if(p==='/api/ai'){
        if(request.method!=='POST')return json({},405)
        if(request.headers.get('X-LJ-Consent')!=='interpret')return json({},403)
        try{
          const command=await interpret(await request.text(),env)
          return command?json(command):json({},422)
        }catch{return json({},503)}
      }
      if(p==='/api/address'){
        try{return await routing(request,env,json)}catch{return json({},502)}
      }
      if(p==='/api/dep'){
        const stop=url.searchParams.get('stop')
        if(request.method!=='GET'||!/^\d{4,6}$/.test(stop))return json({},400)
        try{
          const res=await env.LIVE.fetch(new Request('https://live.internal/api/dep?stop='+stop,{signal:AbortSignal.timeout(4000)}))
          if(res.ok&&res.headers.get('content-type')?.includes('application/json'))return json(await res.json())
        }catch{}
        return json({error:'Live-Daten nicht verfügbar'},502)
      }
      if(!/^\/api\/(?:account|preferences|create|login|logout|tours(?:\/[a-f0-9-]{36})?)$/.test(p))return json({},404)
      try{return await account(request,env,url)}catch{return json({error:'Speichern fehlgeschlagen'},503)}
    }
    if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405})
    if(p==='/live'||p==='/live/')return Response.redirect(new URL('/#live',url),302)
    const path=['/smart','/smart/','/smart/4.2','/flow/winnipeg','/flow/4.3','/flow/4.3.1','/flow/4.3.2'].includes(p)?'/':p
    const response=await env.ASSETS.fetch(path===p?request:new Request(new URL(path,url),request))
    const h=new Headers(response.headers)
    h.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; font-src 'self' data:; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    h.set('X-Content-Type-Options','nosniff')
    h.set('Referrer-Policy','strict-origin-when-cross-origin')
    h.set('Permissions-Policy','camera=(), microphone=(self), geolocation=(self), payment=()')
    h.set('Strict-Transport-Security','max-age=15552000')
    h.set('Cross-Origin-Resource-Policy','same-origin')
    h.set('X-Frame-Options','DENY')
    h.set('X-Robots-Tag','noindex')
    if(p.endsWith('.mjs'))h.set('Content-Type','text/javascript; charset=utf-8')
    if(path==='/'||p.endsWith('.js')||p.endsWith('.mjs'))h.set('Cache-Control','no-cache')
    return new Response(response.body,{status:response.status,headers:h})
  }
}

