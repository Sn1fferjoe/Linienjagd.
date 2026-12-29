import {ingest} from './public/v3/gtfs.mjs'
import {optimize} from './public/optimize.mjs'
import JSZip from './public/jszip.min.js'
import fs from 'node:fs'
const zip=await JSZip.loadAsync(Buffer.concat([0,1,2].map(i=>fs.readFileSync(new URL('./public/gtfs-0'+i+'.bin',import.meta.url)))))
const n=await ingest(zip,'2026-12-29')
const o={from:'20245',start:21600,duration:64800,limit:400,estimate:true,speed:4,ms:16000,modes:['bus'],required:[],excluded:[],date:n.meta.date,method:'auto',buffer:180,width:4,...JSON.parse(process.argv[2]||'{}')}
const results=await optimize(n,o,p=>{if(p.checked)console.log(p.method,p.checked,p.best,p.scans)})
for(let r of results)console.log(r.method,r.coverage,r.missing,r.meters,r.duration)
fs.writeFileSync(process.argv[3]||'run.json',JSON.stringify({options:o,itinerary:results[0]}))
