// Node 24 DOM integration test. No renderer, map tiles, live API or real accounts.
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
import JSZip from '../public/jszip.min.js'
const {parseHTML}=await import(process.env.LJ_DOM||'linkedom')
const file=p=>readFileSync(new URL('../public/'+p,import.meta.url))
const {document,window}=parseHTML(file('index.html').toString())
const el=id=>document.getElementById(id)
const select=sel=>document.querySelector(sel)
const click=sel=>{const e=select(sel);assert.ok(e,sel);return e.onclick({target:e})}
const page=k=>click('button[data-page="'+k+'"]')
const wait=async fn=>{
  for(let i=0;i<300&&!fn();i++)await pause(100)
  assert.ok(fn(),el('status').textContent+' '+el('toast').textContent+' '+el('jStatus').textContent)
}
// Make the timetable fallback deterministic even after archive expiry.
const RealDate=Date
globalThis.Date=class extends RealDate {
 constructor(...args){if(args.length)super(...args);else super('2026-12-29T11:00:00Z')}
 static now(){return RealDate.parse('2026-12-29T11:00:00Z')}
}
const memory=new Map()
const no=()=>{}
window.scrollTo=no
window.HTMLElement.prototype.scrollIntoView=no
Object.defineProperty(window.HTMLSelectElement.prototype,'value',{
 get(){return this._selected??this.querySelector('option[selected]')?.getAttribute('value')??this.querySelector('option[selected]')?.textContent??this.querySelector('option')?.value},
 set(v){this._selected=String(v)}
})
for(const e of document.querySelectorAll('input[type=checkbox]'))e.checked=e.hasAttribute('checked')
el('dialog').showModal=()=>el('dialog').open=true
el('dialog').close=()=>el('dialog').open=false
const self={JSZip}
const channel={onmessage:null}
Object.assign(globalThis,{document,window,innerWidth:1100,location:{hash:''},history:{pushState(a,b,h){location.hash=h}},self,
 setInterval:no,matchMedia:()=>({matches:true}),confirm:()=>true,requestAnimationFrame:fn=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,
 localStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)},
 Worker:class{postMessage(data){channel.onmessage=this.onmessage;self.onmessage({data})}terminate(){}},
 postMessage:data=>channel.onmessage({data}),
 fetch:async url=>url.startsWith('/api/')?Response.json({},{status:503}):new Response(file(url.slice(1)))})
registerHooks({load(url,context,next){
 if(url.endsWith('/public/map.mjs'))return {shortCircuit:true,format:'module',source:`
 export function showMap(rides,i){globalThis.mapRide=rides[i]}
 export function showPoints(points){globalThis.mapRide=null}
 export function reveal(){}
 export function pickPoint(fn){globalThis.pin=fn}`}
 return next(url,context)
}})
const {Library,check}=await import('../public/storage.mjs')
const saved=new Map()
Library.prototype.load=async function(){this.items=saved}
Library.prototype.save=async function(t){saved.set(t.id,{tour:structuredClone(check(t))})}
await import('../public/planner.mjs')
await import('../public/app.mjs')
await wait(()=>document.body.dataset.page==='plan')
assert.match(el('overview').textContent,/72/)
page('stats')
assert.match(el('stats').textContent,/72/)
const old=mapRide
click('#stepBack')
await pause(100)
assert.notEqual(mapRide,old)
click('[data-metric="walk"]')
assert.match(el('reading').textContent,/ m/)
page('journey')
el('estimates').checked=true
await el('finder').onsubmit({preventDefault:no})
await wait(()=>el('saveTrip'))
assert.ok(document.querySelectorAll('[data-result]').length>=2)
console.log(el('jStatus').textContent,el('jResult').textContent.slice(0,180))
await click('#saveTrip')
page('saves')
assert.match(el('library').textContent,/A nach B/)
await click('button[data-act="open"]')
await wait(()=>el('saveTrip'))
click('#follow')
assert.match(el('follow').textContent,/Nächste Fahrt|Am Ziel/)
const missed=mapRide
click('#missed')
await wait(()=>el('saveTrip'))
assert.notEqual(mapRide.trip,missed.trip)
page('live')
await wait(()=>document.querySelector('[data-dep]'))
assert.match(el('liveInfo').textContent,/Nur Fahrplan/)
page('plan')
await click('#begin')
await wait(()=>el('complete'))
click('#complete')
assert.match(el('tour').textContent,/1 \/ 72/)
click('#skip')
click('#close')
page('stats')
assert.match(el('stats').textContent,/1 Linie abgehakt/)
page('journey');page('tour')
assert.match(el('tour').textContent,/1 \/ 72/)
console.log('Navigation, map selection, save, reopen, missed departure, live fallback and active challenge OK')
process.exit(0)
