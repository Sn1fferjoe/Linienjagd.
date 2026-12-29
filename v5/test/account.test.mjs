import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import worker from '../worker.mjs'
const db=new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'))
const env={DB:{prepare(sql){return{bind(...args){const s=db.prepare(sql);return {first:k=>k?s.get(...args)?.[k]:s.get(...args),all:()=>({results:s.all(...args)}),run:()=>({meta:s.run(...args)})}}}},batch:async jobs=>jobs.map(x=>x.run())}}
const base='https://test.local'
function call(path,method='GET',cookie='',body,origin=base){
  return worker.fetch(new Request(base+'/api/'+path,{headers:{'X-LJ':'5',Origin:origin,Cookie:cookie},method,body}),env)
}
const cookie=r=>r.headers.get('Set-Cookie').split(';')[0]
test('sessions, accounts, scope, stale writes, deletion',async()=>{
 const first=await call('create','POST'),a=cookie(first),{code}=await first.json()
 const b=cookie(await call('create','POST'))
 const path='tours/'+crypto.randomUUID()
 const content=JSON.stringify({schema:5,id:path.slice(6),done:[],plan:{rides:[]}})
 assert.equal((await call(path+'?rev=0','PUT',a,content,'https://outside.test')).status,403)
 assert.equal((await call(path+'?rev=0','PUT',a,content)).status,200)
 assert.equal((await call(path,'GET',b)).status,404)
 assert.equal((await call(path,'GET')).status,401)
 assert.equal((await call(path+'?rev=1','PUT',a,content)).status,200)
 assert.equal((await call(path+'?rev=1','PUT',a,content)).status,409)
 const second=cookie(await call('login','POST','',code))
 assert.equal((await call(path,'GET',second)).status,200)
 await call('logout','POST',a)
 assert.equal((await call(path,'GET',a)).status,401)
 assert.equal((await call('account','DELETE',second)).status,200)
 assert.equal((await call('login','POST','',code)).status,401)
 assert.equal(db.prepare('SELECT count(*) AS n FROM tours').get().n,0)
})
