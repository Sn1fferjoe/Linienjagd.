import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import JSZip from '../public/jszip.min.js'
import {ingest} from '../public/v3/gtfs.mjs'
import {audit} from '../public/v4/engine/replay.mjs'
import {optimize} from '../public/optimize.mjs'
import sample from '../public/example.json' with {type:'json'}
const zip=await JSZip.loadAsync(Buffer.concat([0,1,2].map(i=>fs.readFileSync(new URL('../public/gtfs-0'+i+'.bin',import.meta.url)))))
const n=await ingest(zip,sample.options.date)
test('Winnipeg full coverage is replayable',()=>{
 const r=audit(n,sample.options,sample.plan)
 assert.equal(r.coverage,72)
 assert.equal(r.rides.length,91)
 assert.equal(r.rides.at(-1).arr,86400)
 assert.throws(()=>audit(n,{...sample.options,buffer:300},sample.plan))
})
test('reroute from new stop, carry credit, skip cancelled bus, keep break and cutoff',async()=>{
 const m=sample.plan.rides[3],done=[...new Set(sample.plan.rides.slice(0,3).map(x=>x.route))]
 const o={...sample.options,done,from:m.from.id,start:m.dep,duration:5400,rest:[m.dep+1200,m.dep+2100],blocked:[m.serviceDate+'/'+m.trip],ms:3000,minRide:60}
 const pool=await optimize(n,o)
 for(const p of pool){
  const r=audit(n,o,p)
  assert.equal(r.coverage,new Set([...done,...r.rides.map(x=>x.route)]).size)
  for(const x of r.rides){
   assert.notEqual(x.trip,m.trip)
   assert.ok(x.arr<=o.start+o.duration&&x.dep>=o.start&&x.arr-x.dep>=60)
   assert.ok(x.arr<=o.rest[0]||x.dep>=o.rest[1])
  }
 }
})
