// Warm planning and geometry on a fixed feed. No network, DOM or service startup.
import {readFileSync} from 'node:fs'
import {ingest} from '../public/v3/gtfs.mjs'
import {journeys} from '../public/journey.mjs'
import JSZip from '../public/jszip.min.js'
import {geometry} from '../public/v4/worker/shapes.mjs'
const zip=await JSZip.loadAsync(Buffer.concat([0,1,2].map(x=>readFileSync(new URL('../public/gtfs-0'+x+'.bin',import.meta.url)))))
const date='2026-12-29',n=await ingest(zip,date)
const timings=[]
for(let i=0;i<40;i++){
  const start=performance.now()
  const p=journeys(n,{from:{id:'20245'},to:{id:i%4?'10907':'10562'},date,
    goal:['fast','few','safe','balanced','walk'][i%5],arrive:i%2===1,
    at:21600+i*1080,via:[],limit:400,speed:4,buffer:180,changes:3,estimate:true})
  if(!p.length)throw Error('Failed journey '+i)
  await geometry(zip,{rides:p.flatMap(x=>x.rides)},{})
  timings.push(Math.round(performance.now()-start))
}
timings.sort((a,b)=>a-b)
console.log({samples:timings.length,medianMs:timings[19],p95Ms:timings[37],maxMs:timings.at(-1)})
