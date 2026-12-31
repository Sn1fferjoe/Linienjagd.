import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {check} from './public/storage.mjs'
globalThis.self=globalThis
globalThis.JSZip=(await import("./public/jszip.min.js")).default
globalThis.fetch=async path=>new Response(readFileSync('public'+path))
let last
globalThis.postMessage=({type,data})=>{if(type!=='progress')last={type,data}}
await import('./public/planner.mjs')
async function run(type,date,extra={}){
  last=null
  await self.onmessage({data:{job:1,type,date,...extra}})
  assert(last&&last.type!=='failure',last?.data)
  return last.data
}
const date='2026-12-31', start='20245'
const sample=await fetch('/example.json').then(r=>r.json())
const {stops,lines}=await run('load',date)
const options={...sample.options,from:start,date,start:28800,duration:7200,goal:'coverage',ms:4000}
const [plan]=await run('run',date,{options})
assert(plan.rides.length>0)
const verified=await run('path',date,{options,plan,verify:true})
check({options,plan:verified,done:[],cursor:0,log:[],schema:5,id:crypto.randomUUID(),name:'Test'})
console.log('Challenge',lines.length,plan.coverage,plan.rides.length)
const dest=(await fetch('/places.json').then(r=>r.json())).find(p=>p[0]==='Polo Park')
const opts={date,at:28800,from:stops.find(s=>s.id===start),to:{name:dest[0],lat:dest[4]/1e6,lon:dest[5]/1e6},via:[],arrive:false,reorder:false,limit:800,changes:3,buffer:180,speed:4,goal:'balanced',accessible:false,estimate:false,live:false,blocked:[]}
const trips=await run('journey',date,{options:opts})
assert(trips.length)
const trip=trips[0]
check({kind:'journey',options:{...opts,excluded:[],required:[],start:trip.dep,duration:trip.duration},plan:{...trip,total:trip.rides.length},done:[],cursor:0,log:[],schema:5,id:crypto.randomUUID(),name:'Test'})
console.log('Journey',trips.length,'choices',trip.rides.length,'rides')
const example=await run('path',sample.options.date,{options:sample.options,plan:sample.plan,verify:true})
const linesRidden=new Set(example.rides.map(r=>r.route))
console.log('Checked scheduled routes in archived sample for', sample.options.date,linesRidden.size)
assert.equal(linesRidden.size,72)
const firstLeg=trip.rides[0]
const later=await run('later',date,{from:firstLeg.from.id,to:firstLeg.to.id,line:firstLeg.line,after:firstLeg.dep,deadline:86399,blocked:[]})
assert(later>firstLeg.dep&&later<86400)
assert.equal(await run('later',date,{from:firstLeg.from.id,to:firstLeg.to.id,line:firstLeg.line,after:firstLeg.dep,deadline:firstLeg.dep,blocked:[]}),null)
const missed=plan.rides[1],done=[plan.rides[0].route]
const start2=Math.max(missed.dep+1,plan.rides[0].arr+180)
const resume={...options,done,from:missed.from.id,blocked:[missed.serviceDate+'/'+missed.trip],start:start2,duration:options.start+options.duration-start2,ms:2500}
const [next]=await run('run',date,{options:resume})
assert(!next.rides.some(r=>r.serviceDate+'/'+r.trip===resume.blocked[0]))
assert.equal(next.coverage,new Set([...done,...next.rides.map(r=>r.route)]).size)
assert(next.rides.at(-1).arr<=options.start+options.duration)
await run('path',date,{options:resume,plan:next,verify:true})
const full={...sample.options,date,goal:'coverage',ms:4000}
const results=await run('run',date,{options:full})
assert(results.some(p=>p.coverage===72))
console.log(date,'full run',results.map(r=>[r.method,r.coverage,r.total]))
for(const p of results)await run('path',date,{options:full,plan:p,verify:true})
assert(!lines.some(r=>/^1(0[1-9]|1[0-2])$/.test(r.name)))
console.log('Passed missed trip, preserved progress, deadline and route replays')
