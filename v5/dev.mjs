// Local preview. Isolated SQLite and no production bindings.
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {DatabaseSync} from 'node:sqlite'
import worker from './worker.mjs'
const db=new DatabaseSync(':memory:')
db.exec(await readFile(new URL('schema.sql',import.meta.url),'utf8'))
const env={
  OTP_URL:process.env.OTP_URL,OTP_FEED:process.env.OTP_FEED,
  ASSETS:{async fetch(req){
    const path=new URL(req.url).pathname
    const target=new URL('public'+(path==='/'?'/index.html':path),import.meta.url)
    if(!target.href.startsWith(new URL('public/',import.meta.url).href))return new Response('',{status:404})
    const mime={html:'text/html',js:'text/javascript',css:'text/css',json:'application/json',txt:'text/plain',md:'text/plain'}[path==='/'?'html':path.split('.').pop()]
    try{return new Response(await readFile(target),{headers:{'Content-Type':mime||'application/octet-stream'}})}
    catch{return new Response('',{status:404})}
  }},
  DB:{prepare(sql){return{bind(...args){const s=db.prepare(sql);return {first:k=>k?s.get(...args)?.[k]:s.get(...args),all:()=>({results:s.all(...args)}),run:()=>({meta:s.run(...args)})}}}},batch:async jobs=>jobs.map(x=>x.run())}
}
const port=Number(process.env.PORT||4173)
createServer(async(req,res)=>{
  try{
    const parts=[]
    for await(const chunk of req)parts.push(chunk)
    const request=new Request('http://127.0.0.1:'+port+req.url,{method:req.method,headers:req.headers,body:parts.length?Buffer.concat(parts):undefined})
    const result=await worker.fetch(request,env)
    res.writeHead(result.status,Object.fromEntries(result.headers))
    res.end(Buffer.from(await result.arrayBuffer()))
  }catch(e){console.error(e.message);res.writeHead(500);res.end()}
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port))
