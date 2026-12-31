import assert from 'node:assert/strict'
import {local,valid,privateInput} from './public/intent.mjs'
import worker from './worker.mjs'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
const db=new DatabaseSync(':memory:')
db.exec(readFileSync('schema.sql','utf8'))
const rate={limit:async()=>({success:true})}
const env={RATE:rate,AIRATE:rate,AUTH:rate,DB:{prepare(sql){let stmt=db.prepare(sql);return {bind(...args){return {first:async k=>{let row=stmt.get(...args);return k?row?.[k]:row},run:async()=>({meta:stmt.run(...args)}),all:async()=>({results:stmt.all(...args)})}}}},batch:async q=>Promise.all(q.map(s=>s.run()))},AI:{run:async()=>({response:'{"action":"map"}'})}}
const origin='https://example.org'
async function call(path,method='GET',body,cookie='',extra={}){
  const headers={Origin:origin,'X-LJ':'5',cookie,...extra}
  if(body)headers['Content-Length']=Buffer.byteLength(body)
  return worker.fetch(new Request(origin+'/api/'+path,{method,body,headers}),env)
}
for(const t of ['Von Unicity nach Polo Park morgen um 08:00','Challenge ab Unicity um 08:00','Abfahrten #20245','Bus verpasst'])assert(valid(local(t)))
assert.equal(local('Von Unicity nach Polo Park morgen um 08:00').to,'polo park')
assert(!valid({action:'map',code:'noop'}));assert(!valid({action:'delete'}))
assert(privateInput('a'.repeat(48)))
assert.equal((await call('ai','POST','map')).status,403)
assert.equal((await call('ai','POST','map','',{'X-LJ-Consent':'interpret'})).status,200)
assert.equal((await call('create','POST',undefined,'',{Origin:'https://example.net'})).status,403)
assert.equal((await call('tours')).status,401)
async function create(){const r=await call('create','POST');assert.equal(r.status,200);const h=r.headers.get('set-cookie');assert(h.includes('HttpOnly; Secure; SameSite=Strict'));return [h.split(';')[0],(await r.json()).code]}
const [c,key]=await create(),[c2]=await create()
const id=crypto.randomUUID(),path='tours/'+id,tour={...JSON.parse(readFileSync('public/example.json')),id,schema:5,name:'Test',log:[],cursor:0,done:[]}
const put=()=>call(path+'?rev=0','PUT',JSON.stringify(tour),c)
assert.equal((await put()).status,200)
assert.equal((await put()).status,409)
assert.equal((await call(path,'GET',undefined,c2)).status,404)
assert.equal((await call(path,'GET',undefined,c)).status,200)
assert.equal((await call('account','DELETE',undefined,c)).status,200)
assert.equal((await call('login','POST',key)).status,401)
assert.equal(db.prepare('SELECT count(*) n FROM tours').get().n,0)
assert.equal((await call('tours','GET',undefined,c)).status,401)
console.log('Passed command, consent, session, ownership, revision and deletion tests')
const parsed=local('Plane eine Challenge ab Unicity Hub um 8 Uhr mit möglichst vielen Linien und drei Minuten Umstiegszeit.')
assert(valid(parsed))
assert.deepEqual([parsed.action,parsed.time,parsed.buffer],['challenge','08:00',3])
assert.equal((await call('ai','POST','a'.repeat(48),'',{'X-LJ-Consent':'interpret'})).status,422)
env.AI.run=async()=>({response:'{"action":"delete"}'})
assert.equal((await call('ai','POST','remove data','',{'X-LJ-Consent':'interpret'})).status,422)
env.AUTH={limit:async()=>({success:false})}
assert.equal((await call('create','POST')).status,429)
console.log('Passed challenge input, private text, AI allowlist and rate limit tests')
import {matchRide,outlook,predictions} from './public/guidance.mjs'
const r={line:'F6',dep:87000,head:'Centre',from:{id:'20245'}}
const when='2027-01-01T00:10:00'
const rows=predictions({'stop-schedule':{'route-schedules':[{route:{number:'F6'},'scheduled-stops':[{variant:{name:'Centre'},times:{departure:{scheduled:when,estimated:'2027-01-01T00:13:00'}}}]}]}})
const pick=list=>matchRide(r,'2026-12-31',list)
assert.equal(pick(rows).shift,180)
assert.equal(pick([...rows,...rows]),null)
assert.equal(pick([{...rows[0],scheduled:'2026-12-31T00:10:00'}]),null)
assert.equal(pick([{...rows[0],cancel:true,predicted:false}]).cancel,true)
assert(outlook({rides:[r,{...r,dep:87900,slack:100}],dep:r.dep,arr:89000},'2026-12-31',new Map([['20245',rows]]),86000).risk)
assert.equal((await call('account','DELETE',undefined,c2,{'X-LJ-Profile':'stale'})).status,401)
assert((await (await call('account','GET',undefined,c2)).json()).signedIn)
assert.equal(local('Bring mich zu Walmart').to,'walmart')
assert.equal(local('Von Unicity nach Polo Park morgen um 8 Uhr').time,'08:00')
assert.equal(local('Plane meine Challenge ab Unicity um 6 Uhr. Ich möchte möglichst alle Buslinien schaffen.').from,'unicity')
assert.equal(local('Plan my challenge from Unicity at 6').time,'06:00')
console.log('Passed midnight, ambiguous predictions, transfer risk, account switch and bilingual commands')
import {civic,routing} from './routing.mjs'
assert.equal(civic(' 510  Main Street, Winnipeg, MB '),'510 MAIN ST')
assert.equal(civic('1485 Portage Avenue'),'1485 PORTAGE AVE')
assert.equal(civic('500 St. Mary Road'),'500 ST MARY RD')
const sampleAddress={properties:{street_address:'510 MAIN ST'},geometry:{coordinates:[-97.1389,49.9]}}
const address=await routing(new Request(origin,{method:'POST',body:'510 Main Street'}),{},x=>x,async url=>{
  assert.equal(url.searchParams.get('$q'),'510 MAIN ST')
  return Response.json({features:[sampleAddress,sampleAddress]})
})
assert.equal(address.items.length,1)
console.log('Passed civic address normalization and duplicate removal')
import {locate,withoutGPS} from './public/location.mjs'
await assert.rejects(locate({getCurrentPosition(ok,fail){fail({code:1})}}),/abgelehnt/)
const gps=await locate({getCurrentPosition(ok){ok({coords:{latitude:49.88,longitude:-97.3,accuracy:24}})}})
const clean=withoutGPS({from:gps,to:gps},tour.plan)
assert(!JSON.stringify(clean).includes('"gps":true'))
assert.equal(clean.options.from.id,tour.plan.rides[0].from.id)
assert.equal(clean.options.to.id,tour.plan.rides.at(-1).to.id)
console.log('Passed location denial, grant and GPS removal on save')

const h51={'X-LJ-Profile':(await (await call('account','GET',undefined,c2)).json()).profile}
const {defaults}=await import('./public/preferences.mjs')
const pref=(method,rev,data)=>call('preferences?rev='+rev,method,data&&JSON.stringify(data),c2,h51)
assert.equal((await pref('PUT',0,{...defaults,speed:30})).status,400)
assert.equal((await pref('PUT',0,defaults)).status,200)
assert.equal((await pref('PUT',0,defaults)).status,409)
assert.equal((await call('preferences','GET',undefined,c2)).status,401)
assert.deepEqual((await (await pref('GET',1)).json()).data,defaults)
assert.equal((await pref('DELETE',1)).status,200)
assert.equal((await (await pref('GET',2)).json()).data,null)
assert.equal((await pref('PUT',2,defaults)).status,200)
assert.equal((await call('account','DELETE',undefined,c2,h51)).status,200)
assert.equal(db.prepare('SELECT count(*) n FROM preferences').get().n,0)
assert.equal((await call('assist/session','POST')).status,403)
const consent51={'X-LJ-Consent':'interpret'}
const sid51=(await (await call('assist/session','POST',undefined,'',consent51)).json()).id
const stream51=(id,text,headers=consent51)=>worker.fetch(new Request(origin+'/agents/assist/'+id,{method:'POST',body:text,headers:{Origin:origin,'X-LJ':'5','Content-Length':Buffer.byteLength(text),...headers}}),env,{waitUntil(){}})
env.AI.run=async()=>({response:'{"action":"map"}'})
assert.equal((await stream51(sid51,'map',{})).status,403)
assert.equal((await stream51('b'.repeat(48),'map')).status,401)
assert.equal((await stream51(sid51,'password 123456')).status,422)
assert.match(await (await stream51(sid51,'map')).text(),/"commands":\[{"action":"map"}\]/)
env.AI.run=async()=>({response:'[{"action":"map"},{"action":"delete"}]'})
assert.match(await (await stream51(sid51,'map')).text(),/unavailable/)
env.AI.run=async()=>({response:'[{"action":"stats"},{"action":"map"}]'})
assert.match(await (await stream51(sid51,'map')).text(),/stats.*map/)
env.AI_MONTHLY_CALLS=0
assert.match(await (await stream51(sid51,'map')).text(),/unavailable/)
db.exec('UPDATE assist_sessions SET expires=0')
assert.equal((await stream51(sid51,'map')).status,401)
assert.equal((await (await call('transit/cities','GET')).json()).length,2)
console.log('Passed account preferences, stale revisions, session expiry, consent, streaming and monthly limit')
