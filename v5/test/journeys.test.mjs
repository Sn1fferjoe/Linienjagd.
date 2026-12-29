import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import JSZip from '../public/jszip.min.js'
import {ingest,STEP} from '../public/v3/gtfs.mjs'
import {journeys,version} from '../public/journey.mjs'
import {measures} from '../public/analytics.mjs'
import {parsePlans} from '../public/street.mjs'
import {otpBody,routing} from '../routing.mjs'
import {micro} from './v4/fixtures/micro.mjs'
import sample from '../public/example.json' with {type:'json'}
import worker from '../worker.mjs'
import {check,compact} from '../public/storage.mjs'
const bytes=Buffer.concat([0,1,2].map(x=>readFileSync(new URL('../public/gtfs-0'+x+'.bin',import.meta.url))))
const zip=await JSZip.loadAsync(bytes),date='2026-12-29'
const n=await ingest(zip,date)
const stop=id=>n.stops[n.stopIDs.get(id)]
const opts={date,from:stop('20245'),to:stop('10907'),via:[],blocked:[],at:21600,speed:4,buffer:180,changes:3,limit:400,estimate:true,arrive:false,accessible:false,goal:'balanced'}
function verify(network,o,plan){
  assert.ok(o.arrive?plan.arr<=o.at:plan.dep>=o.at)
  assert.ok(plan.rides.length<=o.changes+1)
  let prev
  const via=o.via.map(s=>s.id)
  for(const ride of plan.rides){
    const {t,shift}=network.runs.find(r=>r.day.key===ride.serviceDate&&r.t.id===ride.trip)
    const index=seq=>t.e.findIndex((v,i)=>i%STEP===4&&v===seq)-4
    const [a,b]=ride.sequence.map(index)
    assert.ok(a>=0&&a<b&&t.e[a+3]&1&&t.e[b+3]&2)
    assert.equal(ride.from.id,network.stops[t.e[a]].id)
    assert.equal(ride.to.id,network.stops[t.e[b]].id)
    assert.equal(ride.dep,t.e[a+2]+shift)
    assert.equal(ride.arr,t.e[b+1]+shift)
    assert.ok(!o.blocked.includes(ride.serviceDate+'/'+ride.trip))
    if(o.accessible)assert.equal(t.accessible,true)
    if(ride.walk){
      assert.ok(ride.walk.meters<=o.limit)
      assert.equal(ride.walk.to.id,ride.from.id)
      if(prev)assert.equal(ride.walk.from.id,prev.to.id)
    }else if(prev)assert.equal(ride.from.id,prev.to.id)
    if(prev)assert.ok(ride.dep>=prev.arr+o.buffer+(ride.walk?.seconds||0))
    for(const s of ride.stops){
      const i=via.indexOf(s.id)
      if(i===0||i>0&&o.reorder)via.splice(i,1)
    }
    prev=ride
  }
  assert.deepEqual(via,[])
}
test('feed, 72 routes, no on-request services, analytics totals',()=>{
  assert.ok(version.endsWith(createHash('sha256').update(bytes).digest('hex').slice(0,8)))
  assert.equal(n.lines.filter(l=>l.today).length,72)
  assert.ok(n.lines.every(l=>!/^(10[1-9]|11[0-2])$/.test(l.name)))
  const m=measures({...sample,log:[]})
  assert.equal(m.points.at(-1).lines,72)
  assert.equal(m.total,64800)
  assert.equal(m.meters,6885)
  assert.equal(m.delay,null)
  assert.equal(m.least,0)
  assert.equal(sample.plan.rides.slice(1).filter(r=>!r.slack).length,2)
})
for(const [name,change] of [
 ['Unicity to The Forks',{}],
 ['arrival deadline and accessible buses',{arrive:true,at:9*3600,accessible:true}],
 ['no estimated transfers',{estimate:false}],
 ['via Polo Park',{via:[stop('10562')]}],
 ['two unordered waypoints',{via:[stop('10580'),stop('10562')],reorder:true}],
 ['limit one transfer',{changes:1}],
 ['walk access and egress',{from:{lat:49.8841,lon:-97.31251},to:{lat:49.8878,lon:-97.1307}}],
 ['morning after a missed trip',{blocked:['20261229/'+journeys(n,opts)[0].rides[0].trip]}]
]){
  test(name,()=>{
    const o={...opts,...change},plans=journeys(n,o)
    assert.ok(plans.length>0&&plans.length<=5)
    if(!o.estimate)assert.ok(plans.every(p=>!p.estimated))
    for(const p of plans)verify(n,o,p)
  })
}
test('four filters with infeasible trips never invent connections',()=>{
  assert.equal(journeys(n,{...opts,changes:0}).length,0)
  assert.throws(()=>journeys(n,{...opts,from:{id:'bad'}}))
  assert.throws(()=>journeys(n,{...opts,buffer:-1}))
  assert.throws(()=>journeys(n,{...opts,from:{lat:49.9,lon:-97.1},estimate:false}))
})
test('directed path, reverse scan, exact transfer cutoff, cancellation',async()=>{
  const g=await ingest(await JSZip.loadAsync(await micro()),date)
  const o={...opts,at:32100,from:{id:'S'},to:{id:'T'},estimate:false,goal:'fast'}
  const plans=journeys(g,o)
  assert.equal(plans[0].arr,33360)
  for(const p of plans)verify(g,o,p)
  const latest={...o,at:33360,arrive:true}
  const found=journeys(g,latest)
  assert.ok(found.length)
  for(const p of found)verify(g,latest,p)
  assert.equal(journeys(g,{...latest,at:33359}).length,0)
  assert.equal(journeys(g,{...latest,buffer:181}).length,0)
  assert.equal(journeys(g,{...o,blocked:['20261229/t1']}).length,0)
})
for(const d of ['2026-12-27','2027-01-01','2027-03-14']){
  test('calendar '+d,async()=>{
    const g=await ingest(zip,d),o={...opts,date:d,at:40000,from:stop('20245'),to:stop('10562')}
    const found=journeys(g,o)
    assert.ok(found.length)
    for(const p of found)verify(g,o,p)
  })
}
const url='https://test.local'
const post=(route,body,origin=url)=>new Request(url+'/api/'+route,{method:'POST',headers:{Origin:origin,'X-LJ':'5'},body})
const json=(v,s=200)=>Response.json(v,{status:s})
test('MBT UTC-5 in winter and spring, stop IDs, OTP deadline and walk speed',()=>{
  for(const date of ['2026-12-29','2027-03-14','2027-04-01']){
    const {variables:v}=otpBody({...opts,date,at:7800,arrive:true,via:[stop('10562')]},'WPG')
    assert.equal(v.dateTime.latestArrival,date+'T02:10:00-05:00')
    assert.deepEqual(v.via[0].passThrough.stopLocationIds,['WPG:10562'])
    assert.equal(v.preferences.street.walk.speed,4/3.6)
  }
})
test('OTP adapter filters inaccessible vehicles and maps times to MBT',()=>{
  const place=s=>({...s,stop:{gtfsId:'WPG:'+s.id}})
  const t=Date.parse(date+'T11:01:00Z')
  const leg={mode:'BUS',from:place(opts.from),to:place(opts.to),startTime:t,endTime:t+600000,route:{shortName:'X',gtfsId:'WPG:X'},trip:{gtfsId:'WPG:123'}}
  const result=parsePlans([[leg]],opts)[0]
  assert.equal(result.dep,21660)
  assert.equal(parsePlans([[leg]],{...opts,accessible:true}).length,0)
  const saved={id:crypto.randomUUID(),schema:5,kind:'journey',options:{...opts,excluded:[],required:[],start:result.dep,duration:result.duration},name:'Trip',cursor:0,log:[],done:[],plan:{...result,total:1}}
  check(JSON.parse(compact(saved)))
})
test('no backend and invalid queries fall back safely, city result filtered',async()=>{
  const body=JSON.stringify(opts)
  assert.equal((await (await routing(post('route',body),{},json)).json()).available,false)
  assert.equal((await routing(post('route',body,'https://other.local'),{},json)).status,403)
  assert.equal((await routing(post('route','{}'),{OTP_URL:'https://otp.example'},json)).status,400)
  const result=await routing(post('address','510 Main'),{},json,async endpoint=>{
    assert.equal(endpoint.hostname,'data.winnipeg.ca')
    return json({features:[[-97.14,49.89],[1,2]].map(coordinates=>({geometry:{coordinates},properties:{full_address:'510 MAIN ST'}}))})
  })
  assert.equal((await result.json()).items.length,1)
  assert.equal((await worker.fetch(post('route',body),{RATE:{limit:async()=>({success:false})}})).status,429)
})
test('earliest preview is verified, stricter rules disqualify the 72-line reference',async()=>{
  const {optimize}=await import('../public/optimize.mjs')
  for(const buffer of [180,300]){
    const seen=[]
    const candidates=await optimize(n,{...sample.options,ms:900,buffer},p=>{if(p.candidate)seen.push(p.candidate)},sample.plan)
    assert.ok(seen.length>0)
    if(buffer===180){
      assert.equal(seen[0].coverage,72)
      assert.equal(candidates[0].coverage,72)
    }else{
      assert.ok(seen.every(p=>!p.method.includes('Referenz')))
      assert.ok(candidates.every(p=>p.rides.slice(1).every(r=>r.buffer>=300)))
    }
  }
})
test('shell cache is complete, local imports and bundled timetable available',()=>{
  const file=path=>readFileSync(new URL('../public/'+path,import.meta.url),'utf8')
  const shell=JSON.parse(file('sw.js').match(/const files=(\[.*?\])/)[1].replaceAll("'",'"'))
  const html=file('index.html')
  const ids=Array.from(html.matchAll(/\sid="([^"]+)"/g),m=>m[1])
  assert.equal(new Set(ids).size,ids.length)
  for(const path of shell){
    const body=file(path==='/'?'index.html':path.slice(1))
    assert.ok(body.length>0)
    if(!path.endsWith('mjs'))continue
    for(const [,ref] of body.matchAll(/(?:from\s+|import\s+)['"]([.][^'"]+)['"]/g)){
      const asset=new URL(ref,'http://assets'+path).pathname
      assert.ok(shell.includes(asset),asset)
    }
  }
})
