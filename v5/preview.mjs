import JSZip from './public/jszip.min.js'
import {ingest,csv} from './public/v3/gtfs.mjs'
import {geometry} from './public/v4/worker/shapes.mjs'
import {audit} from './public/v4/engine/replay.mjs'
import fs from 'node:fs'
const zip=await JSZip.loadAsync(Buffer.concat([0,1,2].map(i=>fs.readFileSync(new URL('./public/gtfs-0'+i+'.bin',import.meta.url)))))
const {options,itinerary}=JSON.parse(fs.readFileSync(process.argv[2]))
const n=await ingest(zip,options.date)
const plan=audit(n,options,itinerary)
await geometry(zip,plan,{})
console.log(plan.rides.length,plan.rides.filter(r=>r.path).length)
fs.writeFileSync('public/example.json',JSON.stringify({options,plan}))
const shapes={}
await csv(zip,'shapes',(r)=>{const a=shapes[r.shape_id]??=[];a.push([+r.shape_pt_lat,+r.shape_pt_lon,+r.shape_pt_sequence])})
const seen=new Set(),ways=[]
for(let path of Object.values(shapes)){
  let prev=null,way=[]
  for(const [y,x] of path.sort((a,b)=>a[2]-b[2])){
    const point=[Math.round(y*100000),Math.round(x*100000)]
    if(prev){
      const key=[String(prev),String(point)].sort().join('|')
      if(seen.has(key)){if(way.length)ways.push(way);way=[]}
      else {seen.add(key);if(!way.length)way.push(prev);way.push(point)}
    }
    prev=point
  }
  if(way.length)ways.push(way)
}
fs.writeFileSync('public/network.json',JSON.stringify(ways))
