import {ultra,scope,hints} from './ultra.mjs'
import {reminder} from './dialogue.mjs'
import {assistant} from './assistant.mjs'
import {predictions,matchRide} from './guidance.mjs'
import {routeMotion,stage} from './motion.mjs'
import {placePicker,favorite} from './places.mjs'
import {locate} from './location.mjs'
import {$,esc,icon,clock,short} from './icons.mjs'
import {Library,api,check,compact} from './storage.mjs'
import {showMap,reveal,setupMap,world,viewPoint,position,clearPin} from './map.mjs'
import {connections} from './connections.mjs'
import {dashboard} from './analytics.mjs'
import {version} from './journey.mjs'
const keys=['plan','tour','live','saves','journey','stats','network']
function rail(expanded){
  document.body.classList.toggle('expanded',expanded)
  $('expand').setAttribute('aria-expanded',expanded)
  $('expand').ariaLabel=expanded?'Navigation einklappen':'Navigation erweitern'
}
try{rail(localStorage.ljWide==='true')}catch{}
$('expand').onclick=()=>{
  rail(!document.body.classList.contains('expanded'))
  try{localStorage.ljWide=String(document.body.classList.contains('expanded'))}catch{}
}
const names=['Tour planen','Deine Challenge','Live-Tracker','Gespeicherte Touren','Von A nach B','Statistik','Winnipeg']
// Pinned winter calendar. Older iPads may still have pre-November 2026 tzdata.
const zone='Etc/GMT+5' // Manitoba year-round time for this feed, including older devices
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:zone})
const localTime=()=>new Date().toLocaleTimeString('en-GB',{timeZone:zone,hour12:false})
const nowSec=()=>seconds(localTime())
function seconds(v){const [h,m,s]=v.split(':').map(Number);return h*3600+m*60+(s||0)}
function dateAdd(d,n){return new Date(Date.parse(d+'T00:00Z')+n*86400000).toISOString().slice(0,10)}
function longTime(t){return new Date(t*1000).toISOString().slice(11,16)}
const duration=t=>Math.floor(t/3600)+' h '+String(Math.floor(t%3600/60)).padStart(2,'0')+' min'
const fmt=d=>new Date(d+'T12:00Z').toLocaleDateString('de-DE',{day:'numeric',month:'short',year:'numeric'})
const btn=(id,label,cl='')=>'<button id="'+id+'" class="'+cl+'">'+label+'</button>'
const tag=x=>'<strong class="line">'+esc(x)+'</strong>'
const opt=(val,s,sel=false)=>'<option value="'+esc(val)+'" '+(sel?'selected':'')+'>'+esc(s)+'</option>'
const dialog=$('dialog')
let onCancel=null,toastTimer
function close(){dialog.close();onCancel=null;if($('key'))$('content').replaceChildren()}
function modal(title,body,cancel=null){
  $('dtitle').textContent=title;$('content').innerHTML=body;onCancel=cancel
  if(!dialog.open)dialog.showModal()
  dialog.scrollTop=0
}
dialog.oncancel=()=>{onCancel?.();onCancel=null;if($('key'))$('content').replaceChildren()}
$('close').onclick=()=>{onCancel?.();close()}
function note(s){
  $('toast').textContent=s;$('toast').classList.add('visible');clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>$('toast').classList.remove('visible'),3200)
}
function error(e){note(e.message||String(e))}
window.addEventListener('unhandledrejection',e=>error(e.reason))
document.querySelectorAll('[data-i]').forEach(i=>i.outerHTML=icon(i.dataset.i))
const updateTime=()=>$('local').textContent=localTime().slice(0,5)
updateTime();setInterval(updateTime,10000)
$('buffer').innerHTML=Array.from({length:16},(_,i)=>opt(i,i+' Min.',i===3)).join('')
const inSeason=today()>=$('date').min&&today()<=$('date').max
if(inSeason)$('date').value=today()
else {
  const warning=document.createElement('p')
  warning.className='warn'
  warning.textContent='Archivfahrplan · Für heute fehlen Daten. Nur Fahrten zwischen 13.12.2026 und 10.04.2027 planbar.'
  $('layout').before(warning)
}
let mapRequest=0,pinContext
let worker,seq=0,loaded='',queue=Promise.resolve(),pending=new Map(),lines=[],stops=[],page='plan',active,view,example,selected=0,choices=[],liveStop,liveRequest=0
let configuration={from:'20245',to:'',hub:'',excluded:[],required:[]}
let account='',status='Auf diesem Gerät',manual=[],booted=false
const library=new Library(s=>{status=s;$('syncInfo').textContent=s;if($('savedState'))$('savedState').textContent=s;if(s.includes('!')||s.includes('Konflikt'))note(s)})
const trips=connections({modal,close,note,job,stops:()=>stops,openLive,today,nowSec,seconds,library,savedStatus:()=>status})
function notice(text=''){
  $('mapNotice').hidden=!text;$('mapNotice').textContent=text
}
setupMap({
  pin:p=>pinContext=p&&!p.gps?p:null,
  note,unfollow:()=>trips.unfollow(),
  search:()=>placePicker({modal,close,note,stops,title:'Auf der Karte suchen',select:p=>{viewPoint(p);if(p.gps)position(p)}}),
  locate:async()=>{
    const token=++mapRequest
    notice('Standort wird ermittelt …')
    try{
      const p=await locate()
      if(token!==mapRequest||document.hidden)return
      notice('Standort · ± '+p.accuracy+' m'+(p.accuracy>100?' · Bitte den Punkt prüfen.':''))
      viewPoint(p);position(p)
    }catch(e){if(token===mapRequest){notice(e.message);note(e.message)}}
  },
  select:(key,p)=>{
    if(key==='star')return note(favorite(p))
    if(key==='near')return nearby(p,false,true,openLive)
    if(key==='live')return openLive(p)
    if(!booted)return note('Fahrplan lädt noch.')
    if(key==='via'&&p.gps)return nearby(p,false,true,s=>{go('journey');trips.setPoint('via',s)})
    go('journey');trips.setPoint(key,p)
  }
})
function resetWorker(){
  worker?.terminate();loaded=''
  for(const {reject} of pending.values())reject(Error('Abgebrochen'))
  pending.clear()
  worker=new Worker(new URL('./planner.mjs',import.meta.url),{type:'module'})
  worker.onerror=()=>{for(const {reject} of pending.values())reject(Error('Fahrplan konnte nicht geladen werden. Seite neu laden.'));pending.clear()}
  worker.onmessage=({data:{job,type,data}})=>{
    const p=pending.get(job)
    if(!p)return
    if(type==='progress')return p.progress(data)
    pending.delete(job)
    if(type==='failure')p.reject(Error(data));else p.resolve(data)
  }
}
resetWorker()
function job(type,payload,progress=()=>{}){
  const run=()=>new Promise((resolve,reject)=>{
    const job=++seq
    pending.set(job,{resolve,reject,progress})
    worker.postMessage({type,job,...payload})
  })
  const p=queue.then(run,run)
  queue=p.catch(()=>{})
  return p
}
const stop=id=>stops.find(s=>s.id===id)
function configLabels(){
  for(const k of ['from','to','hub']){
    const v=stop(configuration[k])
    $(k).textContent=v?short(v.name)+' · #'+v.id:(k==='from'?'Bitte auswählen':k==='to'?'Beliebig':'Egal')
  }
  for(const key of ['from','to','hub'])$(key).title=$(key).textContent
  $('lineCount').textContent='Linien auswählen · '+lines.filter(l=>!configuration.excluded.includes(l.id)).length+(configuration.required.length?' / '+configuration.required.length+' Pflicht':'')
  $('walkHint').hidden=$('walk').value!=='estimate'
}
async function load(date){
  if(!date||date<$('date').min||date>$('date').max)throw Error('Datum außerhalb des Fahrplans.')
  if(loaded===date&&lines.length){$('go').disabled=false;return}
  $('go').disabled=true;$('status').textContent='Fahrplan wird geladen …'
  let n
  for(let attempt=0;attempt<2;attempt++){
    let timer
    try{
      n=await Promise.race([job('load',{date}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Zeitüberschreitung beim Fahrplanimport')),20000)})])
      break
    }catch(e){
      if(attempt||pending.size>1)throw e
      resetWorker()
      if(!$('opening').hidden)$('opening').querySelector('small').textContent='Fahrplan wird erneut geladen …'
    }finally{clearTimeout(timer)}
  }
  loaded=date;lines=n.lines;stops=n.stops
  $('status').textContent='Nach Fahrplan · Ortszeit Winnipeg'
  configLabels();$('go').disabled=false
}
$('date').onchange=async()=>{try{await load($('date').value)}catch(e){$('status').textContent=e.message}}
$('walk').onchange=configLabels
function pick(kind,cb,closeAfter=true){
  const optional=['hub','to'].includes(kind)
  modal(({from:'Starthaltestelle',to:'Zielhaltestelle',hub:'Bevorzugter Umstieg',live:'Live-Haltestelle',resume:'Aktueller Halt'})[kind],'<input id="query" type="search" placeholder="Name oder Haltestellennummer" aria-label="Haltestelle suchen" autocomplete="off">'+(optional?btn('clearPick','Keine Vorgabe','quiet'):'')+'<div id="hits" class="stoplist"></div>')
  const set=s=>{if(closeAfter)close();cb(s)}
  if(optional)$('clearPick').onclick=()=>set(null)
  const draw=()=>{
    const q=$('query').value.toLowerCase().trim().replace(/^#/,'')
    const list=stops.filter(s=>(kind==='to'||kind==='live'||s.board)&&(s.id.includes(q)||s.name.toLowerCase().includes(q||'unicity'))).sort((a,b)=>(b.id===q)-(a.id===q)).slice(0,60)
    $('hits').innerHTML=list.map((s,i)=>'<button data-id="'+i+'">'+esc(s.name)+'<small>#'+esc(s.id)+'</small></button>').join('')||'<p>Kein Treffer. Versuche eine Haltenummer.</p>'
    $('hits').querySelectorAll('button').forEach(b=>b.onclick=()=>set(list[b.dataset.id]))
  }
  $('query').oninput=draw;draw();$('query').focus()
}
// Challenges still count actual bus legs only. Convert the chosen place to
// a boarding/alighting stop explicitly before changing their configuration.
async function nearby(point,last,live,onSelect){
  const title=live?'Haltestellen in der Nähe':last?'Ausstieg wählen':'Einstieg wählen'
  let canceled=false
  modal(title,'<p id="looking" role="status">Gehwege werden berechnet …</p>',()=>{canceled=true})
  try{
    const date=live?today():$('date').value,speed=live?4:Math.max(2,Math.min(6,+$('speed').value||4))
    const items=await job('access',{point,last,date,speed})
    if(canceled||!dialog.open||!$('looking'))return
    const intro=live?(point.gps?'Standort · ± '+point.accuracy+' m':esc(point.name)):esc(point.name)+' · Die Challenge '+(last?'endet':'beginnt')+' am gewählten Halt.'
    modal(title,'<p class="tip">'+intro+'</p>'+(items.length?'<div class="stoplist">'+items.map(({stop,meters,seconds},i)=>'<button data-near="'+i+'">'+esc(stop.name)+'<small>#'+esc(stop.id)+' · '+meters+' m zu Fuß · '+Math.ceil(seconds/60)+' min</small></button>').join('')+'</div><small>Bei '+speed+' km/h · Zugänge geschätzt</small>':'<p>Kein Fußweg innerhalb von 1.500 m gefunden. Wähle einen Halt über die Suche.</p>'))
    $('content').querySelectorAll('[data-near]').forEach(b=>b.onclick=()=>{close();onSelect(items[b.dataset.near].stop)})
  }catch(e){if(!canceled&&$('looking'))$('looking').textContent=e.message}
}
document.querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>{
  const kind=b.dataset.pick
  const apply=s=>{configuration[kind]=s?.id||'';configLabels();if(s)variant(s)}
  if(kind!=='from'&&kind!=='to')return pick(kind,apply)
  const last=kind==='to'
  placePicker({modal,close,note,stops,optional:last,boarding:!last,title:last?'Challenge-Ziel':'Challenge-Start',
    select:p=>!p||p.id?apply(p):nearby(p,last,false,apply)})
})
async function variant(s,line,sec=nowSec(),day){
  const current=++variantId
  try{
    const ride=await job('variant',{date:day||(page==='live'?today():loaded||$('date').value),id:s.id,line,sec})
    if(current!==variantId)return
    showMap([ride],0,()=>{},openLive)
    $('details').insertAdjacentHTML('afterbegin','<div class="between tip">Linienvorschau ab #'+esc(s.id)+btn('returnMap','Zur Tour','quiet')+'</div>')
    $('returnMap').onclick=()=>focusRide(selected,false)
  }catch(e){error(e)}
}
let variantId=0
$('filters').onclick=()=>{
  modal('Linien auswählen','<p class="tip">Pflichtlinien müssen in der Tour vorkommen. Ausgeschlossene Linien werden auch für Umstiege gesperrt.</p><div class="actions">'+btn('include','Alle einbeziehen')+btn('exclude','Alle abwählen')+'</div><div id="lineSelect">'+lines.map((l,i)=>'<label>'+esc(l.name)+' · '+esc(l.long)+'<select data-line="'+i+'">'+['Dabei','Pflicht','Aus'].map((x,j)=>opt(j,x,j===(configuration.required.includes(l.id)?1:configuration.excluded.includes(l.id)?2:0))).join('')+'</select></label>').join('')+'</div>'+btn('apply','Übernehmen','primary'))
  const boxes=[...$('lineSelect').querySelectorAll('select')]
  $('include').onclick=()=>boxes.forEach(b=>b.value='0')
  $('exclude').onclick=()=>boxes.forEach(b=>b.value='2')
  $('apply').onclick=()=>{
    if(boxes.every(b=>b.value==='2'))return note('Mindestens eine Linie auswählen.')
    configuration.excluded=boxes.filter(b=>b.value==='2').map(b=>lines[b.dataset.line].id)
    configuration.required=boxes.filter(b=>b.value==='1').map(b=>lines[b.dataset.line].id)
    close();configLabels()
  }
}
const num=k=>Number($(k).value)
function settings(){
  const start=seconds($('start').value),duration=num('hours')*3600,date=$('date').value
  let pause=seconds($('breakAt').value)
  if(pause<start)pause+=86400
  const rest=num('breakFor')?[pause,pause+num('breakFor')*60]:null
  if(rest&&(!Number.isFinite(pause)||rest[1]>start+duration))throw Error('Die Pause muss ins Zeitfenster passen.')
  if(dateAdd(date,Math.floor((start+duration-1)/86400))>$('date').max)throw Error('Das Ende liegt außerhalb des Fahrplans.')
  if(!stop(configuration.from)?.board)throw Error('Starthaltestelle auswählen.')
  return {network:version,...structuredClone(configuration),alerts:$('alerts').checked,goal:$('goal').value,modes:['bus'],start,date,duration,buffer:num('buffer')*60,limit:$('walk').value==='none'?0:num('limit'),estimate:$('walk').value==='estimate',speed:num('speed'),ms:num('budget')*1000,width:num('width'),method:$('method').value,rest,minRide:num('minRide')*60}
}
function restore(o){
  configuration={from:o.from,to:o.to||'',hub:o.hub||'',excluded:o.excluded,required:o.required}
  const values={date:o.date,start:longTime(o.start),hours:o.duration/3600,buffer:o.buffer/60,goal:o.goal||'coverage',limit:o.limit||400,speed:o.speed,walk:o.estimate?'estimate':o.limit?'published':'none',method:o.method||'auto',width:o.width||4,budget:o.ms/1000,minRide:(o.minRide||0)/60,breakFor:o.rest?(o.rest[1]-o.rest[0])/60:0,breakAt:longTime(o.rest?.[0]||43200)}
  $('alerts').checked=o.alerts===true
  for(const [k,v] of Object.entries(values))$(k).value=v
  configLabels()
}
$('setup').onsubmit=e=>{e.preventDefault();try{calculate(settings())}catch(e){error(e)}}
async function calculate(options,replan=false){
  let candidate,take=false,cancelled=false
  const cancel=()=>{$('labText').textContent='Suche abgebrochen';cancelled=true;resetWorker();load(options.date).catch(error)}
  modal(replan?'Resttour berechnen':'Tour berechnen',routeMotion()+'<p id="progress" role="status">Fahrplan vorbereiten …</p><progress id="budgetBar" max="'+options.ms+'" value="0"></progress><small id="elapsed"></small><button id="take" class="primary" hidden>Beste Tour übernehmen</button>'+btn('cancel','Abbrechen'),cancel)
  $('cancel').onclick=()=>{cancel();close()}
  $('take').onclick=()=>{
    if(!candidate)return
    take=true
    $('take').hidden=true
    $('progress').textContent='Tour und Streckenverlauf prüfen …'
    resetWorker()
  }
  const lab=new Map()
  $('labRuns').replaceChildren()
  $('labText').textContent='Vergleich läuft …'
  const init=performance.now()
  const timer=setInterval(()=>{if(!$('elapsed'))return;const t=Math.round(performance.now()-init);$('budgetBar').value=t;$('elapsed').textContent=(t/1000).toFixed(1)+' s · Suchbudget '+options.ms/1000+' s'},120)
  try{
    await load(options.date)
    if(cancelled)return
    const pool=await job('run',{date:options.date,options},p=>{
      if(p.candidate&&$('take')){
        candidate=p.candidate
        $('take').hidden=false
        $('take').textContent=p.best+' / '+p.total+' Linien jetzt prüfen'
      }
      if(p.run){
        lab.set(p.method,p.run)
        $('labText').textContent='Letzte Suche · beste gefundene Abdeckung je Verfahren'
        $('labRuns').innerHTML=[...lab].map(([method,x])=>'<div class="runRow"><b>'+esc(method)+'</b><div><span>'+x.best+' / '+p.total+' Linien</span><div class="runTrack"><i style="--ratio:'+x.best/p.total+'"></i></div></div><small>'+(x.ms/1000).toFixed(2)+' s</small></div>').join('')
      }
      if(p.total)stage($('content'),Math.floor(6*(p.best||0)/p.total))
      if($('progress'))$('progress').textContent=p.method+' · '+(p.best?p.best+' / '+p.total+' Linien':'Suche läuft')+(p.checked?' · '+p.checked+' geprüft':'')
    }).catch(async e=>{
      if(!take||cancelled||e.message!=='Abgebrochen')throw e
      const plan=await job('path',{date:options.date,options,plan:candidate,verify:true})
      return [{...plan,method:candidate.method}]
    })
    if(cancelled)return
    close()
    if(!lab.size)$('labText').textContent='Frühzeitig übernommene Tour · kein vollständiger Vergleich'
    if(replan)return compare(pool,options)
    choices=pool
    const t={id:crypto.randomUUID(),name:'Winnipeg · '+fmt(options.date)+' · '+clock(options.start),schema:5,done:[],log:[],date:options.date,initial:options,options,plan:pool[0],cursor:0}
    await activate(t,true)
    if(!status.includes('Nicht gespeichert'))note('Tour gespeichert · '+t.plan.coverage+' Linien geplant')
    if(innerWidth<900)reveal()
  }catch(e){if(!cancelled)$('labText').textContent='Suche ohne vollständigen Vergleich';if(e.message!=='Abgebrochen')modal('Keine Tour gefunden','<p>'+esc(e.message)+'</p>'+btn('retry','Einstellungen prüfen','primary'));if($('retry'))$('retry').onclick=close}
  finally{clearInterval(timer)}
}
const progress=t=>t.done.filter(id=>!t.options.excluded.includes(id)).length
const coverage=(plan,done)=>new Set([...plan.rides.map(r=>r.route),...done]).size
function storeActive(){
  if(!active)return
  try{localStorage.setItem('lj5:'+library.scope,active.id)}catch{}
  return library.save(active)
}
async function activate(t,save=false){
  check(t);await load(t.options.date)
  active=structuredClone(t);active.network=lines;view=active
  try{localStorage.setItem('lj5:'+library.scope,t.id)}catch{}
  if(save)await storeActive()
  restore(t.initial||t.options)
  renderPlan(Math.min(active.cursor||0,active.plan.rides.length-1))
  if(page==='tour')drawTour()
  if(page==='live')nextLive()
}
function stats(){
  if(!view){$('analysis').textContent='Berechne zuerst eine Tour.';return}
  dashboard(view,view===example,selected,i=>{if(page==='stats')focusRide(i,false,true)},library.list())
}
function focusRide(i,scroll=true,fromPlot=false){
  if(!view||!view.plan.rides[i])return
  variantId++;selected=i
  showMap(view.plan.rides,i,focusRide,openLive,view===example)
  if(page==='stats'&&!fromPlot)stats()
  $('itinerary').querySelector('[data-ride][aria-pressed=true]')?.setAttribute('aria-pressed','false')
  const cell=$('itinerary').querySelector('[data-ride="'+i+'"]')
  if(cell){
    cell.setAttribute('aria-pressed','true')
    const container=$('legs')
    container.scrollTop=Math.max(0,cell.parentElement.offsetTop)
  }
  if(scroll)reveal()
}
function renderPlan(index=0){
  if(!view){$('overview').replaceChildren();$('itinerary').replaceChildren();return}
  const {plan:r,options:o}=view,ex=view===example,started=!!active?.started
  const planned=coverage(r,view.done)
  const relevant=view.network||lines
  const missing=relevant.filter(l=>!o.excluded.includes(l.id)&&!view.done.includes(l.id)&&!r.rides.some(v=>v.route===l.id))
  const count=ex?r.total:planned+missing.length
  $('overview').innerHTML='<div class="between"><div><h2>'+ (ex?'Beispieltour ab Unicity':esc(view.name))+'</h2><small>'+fmt(o.date)+' · '+clock(o.start)+' – '+clock(r.rides.at(-1).arr)+' · '+r.rides.length+' Fahrten · '+r.meters+' m zu Fuß</small></div><b class="total">'+planned+'<small> / '+count+'</small></b></div>'+
  '<div class="strip" aria-label="'+planned+' von '+count+' Linien geplant">'+Array.from({length:count},(_,i)=>'<i class="'+(i<planned?'yes':'')+'"></i>').join('')+'</div>'+
  '<div class="between"><small>'+(ex?'06:00 ab #20245 · 3 Min. Puffer':esc(r.method||'Import')+' · nach Fahrplan')+(r.estimated?' · Fußwege geschätzt':'')+'</small>'+(!ex&&missing.length?'<button id="missing" class="quiet">'+missing.length+' offen</button>':'')+'</div>'+
  (choices.length>1&&!started?'<div class="alternatives">'+choices.map((p,i)=>'<button data-alt="'+i+'" aria-pressed="'+(p.rides[0].trip===r.rides[0].trip&&p.duration===r.duration&&p.meters===r.meters)+'">'+esc(p.method)+' · '+p.coverage+' Linien<small>'+duration(p.duration)+' · '+p.meters+' m</small></button>').join('')+'</div>':'')+
  '<div class="actions">'+btn('begin',ex?'Beispiel starten':started?'Challenge öffnen':'Challenge starten','primary')+btn('download','JSON sichern')+'</div>'
  $('overview').insertAdjacentHTML('beforeend','<button id="curveLink" class="rowbtn">'+icon('chart')+'Tourverlauf & Statistik'+icon('chevron')+'</button>')
  $('curveLink').onclick=()=>go('stats')
  if(r.estimated||r.rides.some(x=>x.slack===0))$('overview').insertAdjacentHTML('beforeend','<small class="warn">'+(r.estimated?'Gehwege vor Ort prüfen. ':'')+(r.rides.slice(1).filter(x=>x.slack===0).length||0)+' Umstiege ohne zusätzliche Reserve.</small>')
  if($('missing'))$('missing').onclick=()=>modal('Offene Linien','<p>'+missing.map(l=>esc(l.name)).join(', ')+'</p><small>Die Suche hat diese Linien nicht erreicht. Andere Verbindungen können möglich sein.</small>')
  $('begin').onclick=begin
  $('download').onclick=()=>download(view)
  $('overview').querySelectorAll('[data-alt]').forEach(b=>b.onclick=()=>{active.plan=choices[b.dataset.alt];storeActive();renderPlan()})
  $('itinerary').innerHTML='<div id="legs">'+r.rides.map((x,i)=>'<article class="leg">'+(x.pause?'<small>Pause · '+Math.round(x.pause/60)+' min</small>':'')+(x.walk?'<small>'+x.walk.meters+' m gehen · '+Math.ceil(x.walk.seconds/60)+' min'+(x.walk.kind==='estimate'?' · geschätzt':'')+'</small>':'')+'<button data-ride="'+i+'"><time>'+clock(x.dep,true)+'</time>'+tag(x.line)+'<span><b>'+esc(x.from.name)+'</b><small>bis '+esc(x.to.name)+' · '+clock(x.arr,true)+'</small>'+(i?'<small class="'+(x.slack<60?'warn':'')+'">Reserve '+Math.floor(x.slack/60)+' min '+x.slack%60+' s</small>':'')+'</span></button><button data-live="'+i+'" aria-label="Live-Abfahrten '+esc(x.line)+'" class="quiet">'+icon('signal')+'</button></article>').join('')+'</div>'
  $('itinerary').querySelectorAll('[data-ride]').forEach(b=>b.onclick=()=>focusRide(+b.dataset.ride))
  $('itinerary').querySelectorAll('[data-live]').forEach(b=>b.onclick=()=>{const i=+b.dataset.live;focusRide(i,false);openLive(r.rides[i].from)})
  focusRide(index,false)
}
async function begin(){
  if(!active){
    if(!confirm('Die Beispieltour vom 29.12.2026 ab 06:00 mit geschätzten Fußwegen starten? Für eigene Einstellungen zuerst eine Tour berechnen.'))return
    const t={...example,options:{...example.options,network:version},done:[...manual],id:crypto.randomUUID(),name:'Winnipeg · '+fmt(example.options.date),log:[],cursor:0}
    await activate(t,true)
  }
  if(!active.started){active.started=Date.now();choices=[];await storeActive();renderPlan(active.cursor)}
  go('tour')
}
function showBoard(el){
  const done=active?.done||manual
  el.innerHTML='<h3>Gefahrene Linien</h3><p class="tip">Nach mindestens einem Halt abhaken. Erneutes Tippen entfernt den Haken.</p><div class="board">'+(active?.network||lines).filter(l=>!active?.options.excluded.includes(l.id)).map(l=>'<button data-toggle="'+esc(l.id)+'" title="'+esc(l.long)+'" aria-pressed="'+done.includes(l.id)+'">'+esc(l.name)+'</button>').join('')+'</div>'
  el.querySelectorAll('button').forEach(b=>b.onclick=()=>{
    const id=b.dataset.toggle
    if(done.includes(id))done.splice(done.indexOf(id),1);else done.push(id)
    if(active){active.started ||= Date.now();storeActive();renderPlan(selected);if(page==='tour')drawTour();else nextLive()}
    else{try{localStorage.lj5manual=JSON.stringify(manual)}catch{}showBoard(el)}
  })
}
const currentRide=()=>active?.plan.rides[active.cursor]
function rideCard(r){
  return '<div class="nextRide"><div class="between">'+tag(r.line)+'<b>'+clock(r.dep,true)+'</b></div><h3>'+esc(r.from.name)+'</h3><small>Richtung '+esc(r.head)+'<br>bis '+esc(r.to.name)+' · '+clock(r.arr,true)+'</small>'+(r.walk?'<small>Vorher '+r.walk.meters+' m Fußweg'+(r.walk.kind==='estimate'?' (geschätzt)':'')+'</small>':'')+'</div>'
}
function drawTour(){
  const el=$('tour')
  if(!active?.started){
    el.innerHTML='<h2>Challenge starten</h2><p>Übernimm die angezeigte Tour oder berechne zuerst eine eigene.</p>'+btn('startNow','Tour übernehmen','primary')+'<div id="free"></div>'
    $('startNow').onclick=begin;showBoard($('free'));return
  }
  const t=active,r=currentRide(),n=progress(t),total=(t.network||lines).filter(l=>!t.options.excluded.includes(l.id)).length
  el.innerHTML='<div class="between"><h2>'+n+' / '+total+' gefahren</h2>'+btn('rename','Umbenennen','quiet')+'</div><progress max="'+total+'" value="'+n+'"></progress><small id="savedState">'+esc(status)+'</small>'+
    (t.ended?'<h2>Challenge beendet</h2><p>'+t.log.length+' bestätigte Fahrten · '+n+' verschiedene Linien</p>'+btn('resume','Fortsetzen')+btn('replay','Tour abspielen','primary'):
    (r?rideCard(r)+'<div id="advice51" class="tip" role="status" hidden></div><div id="alert" class="tip" role="status" hidden></div>'+btn('complete',icon('check')+'Fahrt bestätigen','primary')+'<div class="actions">'+btn('showRide','Karte')+btn('liveRide','Live')+btn('skip','Überspringen')+'</div>':'<h3>Ende der geplanten Tour</h3>')+
    btn('reroute',icon('refresh')+'Bus verpasst / neu planen','wide')+
    '<div class="actions">'+(t.prev?btn('undo','Umplanung zurück'):'')+(t.cursor?btn('backRide','Zurück'):'')+btn('end','Beenden')+'</div>')+
    '<div id="board"></div><details><summary>Fahrtenverlauf · '+t.log.length+'</summary>'+t.log.map(x=>'<p>'+esc(x.line)+' · '+esc(x.from.name)+' → '+esc(x.to.name)+'</p>').join('')+'</details>'
  const bind=(id,fn)=>{if($(id))$(id).onclick=fn}
  bind('rename',()=>rename(t))
  bind('showRide',()=>focusRide(t.cursor));bind('liveRide',()=>openLive(r.from))
  bind('complete',()=>advance(true));bind('skip',()=>advance(false))
  bind('backRide',()=>{t.cursor--;const last=t.log.at(-1);if(last&&last.trip===currentRide().trip&&last.dep===currentRide().dep){t.log.pop();if(last.added)t.done=t.done.filter(id=>id!==last.route)}storeActive();drawTour();renderPlan(t.cursor)})
  bind('reroute',()=>planAgain())
  bind('undo',()=>{const {options,plan,cursor}=t.prev;Object.assign(t,{options,plan,cursor,events:t.prev.events||[],prev:null});storeActive();renderPlan(Math.min(cursor,plan.rides.length-1));drawTour();note('Vorherige Route wiederhergestellt')})
  bind('end',()=>{t.ended=Date.now();storeActive();drawTour()})
  bind('resume',()=>{delete t.ended;storeActive();drawTour()})
  bind('replay',()=>{const path=t.log.length?t.log:t.plan.rides;showMap(path,0,i=>focusRide(Math.min(i,t.plan.rides.length-1)),openLive);$('whole').disabled=false;$('whole').click();$('playback').click();reveal()})
  showBoard($('board'))
  if(r&&!t.ended&&page==='tour')warnCurrent()

}
function advance(confirm){
  const t=active,r=currentRide()
  if(!r)return
  if(confirm){
    const added=!t.done.includes(r.route)
    if(added)t.done.push(r.route)
    const live=prediction?.ride===r&&Date.now()-prediction.time<90000?prediction.delay:null
    t.log.push({...r,added,confirmedAt:Date.now(),...(live!=null?{delayMin:live}:{})})
    t.prev=null
    note(added?'Linie '+r.line+' abgehakt':'Fahrt bestätigt · Linie schon gezählt')
  }
  if(!confirm)return planAgain(r)
  t.cursor++
  storeActive();drawTour();renderPlan(Math.min(t.cursor,t.plan.rides.length-1))
  if(confirm&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&!document.body.classList.contains('less')){
    const check=[...$('board').querySelectorAll('button')].find(b=>b.dataset.toggle===r.route)
    check?.animate([{transform:'scale(.94)'},{transform:'scale(1.07)',offset:.55},{transform:'scale(1)'}],{duration:250,easing:'cubic-bezier(.23,1,.32,1)'})
    $('tour').querySelector('h2')?.animate([{opacity:.35,transform:'translateY(12%)'},{opacity:1,transform:'translateY(0)'}],{duration:200,easing:'cubic-bezier(.23,1,.32,1)'})
  }

}
function planAgain(missed=currentRide(),reason='miss'){
  const t=active,o=t.options,deadline=o.start+o.duration
  const elapsed=Math.round((Date.parse(today())-Date.parse(o.date))/86400000)*86400+nowSec()
  const earliest=Math.max(o.start,(t.log.at(-1)?.arr??(o.start-o.buffer))+o.buffer)
  const time=Math.max(earliest,missed?missed.dep+1:earliest,elapsed>=0&&elapsed<deadline?elapsed:0)
  const initial={stop:missed?.from||t.log.at(-1)?.to||stop(o.from),time,why:missed?reason:'break',minutes:0}
  function draw(state){
    modal('Resttour planen','<p>'+(progress(t)===1?'Eine Linie bleibt abgehakt.':progress(t)+' Linien bleiben abgehakt.')+' Du kannst die neue Tour vor dem Übernehmen prüfen.</p><label>Grund<select id="reason">'+['Bus verpasst','Fahrt fällt aus','Verspätung','Pause','Anderer Standort'].map((s,i)=>opt(['miss','cancel','delay','break','move'][i],s,state.why===['miss','cancel','delay','break','move'][i])).join('')+'</select></label><button id="here" class="rowbtn">'+esc(state.stop.name)+' · #'+esc(state.stop.id)+icon('chevron')+'</button><div class="pair"><label>Tag<select id="day">'+[0,1,2].filter(d=>d*86400<deadline).map(d=>opt(d,fmt(dateAdd(o.date,d)),Math.floor(state.time/86400)===d)).join('')+'</select></label><label>Abfahrt ab<input id="when" step="1" type="time" value="'+new Date(state.time*1000).toISOString().slice(11,19)+'"></label></div><div class="pair"><label>Pause (Min.)<input id="pause" type="number" min="0" max="720" value="'+state.minutes+'"></label><label>Umstieg (Min.)<input type="number" id="margin" value="'+(state.margin??o.buffer/60)+'" min="0" max="30"></label></div><p class="tip">Ende bleibt '+clock(deadline)+'. Zeiten nach Fahrplan. Bei Verspätung die früheste tatsächliche Abfahrt angeben.</p><p id="problem" role="alert"></p>'+btn('recalculate','Neu berechnen','primary'))
    const values=()=>({...state,why:$('reason').value,time:seconds($('when').value)+num('day')*86400,minutes:num('pause'),margin:num('margin')})
    $('here').onclick=()=>{const val=values();if(!Number.isFinite(val.time))val.time=time;pick('resume',s=>draw({...val,stop:s}),false)}
    $('recalculate').onclick=()=>{
      const v=values(),blocked=new Set(o.blocked||[])
      if(missed&&['miss','cancel'].includes(v.why))blocked.add(missed.serviceDate+'/'+missed.trip)
      let start=v.time+v.minutes*60
      if(t.log.length)start=Math.max(start,t.log.at(-1).arr+v.margin*60)
      if(o.rest&&start>=o.rest[0]&&start<o.rest[1])start=o.rest[1]
      if(v.why==='delay'&&missed&&start<=missed.dep)blocked.add(missed.serviceDate+'/'+missed.trip)
      if(!Number.isSafeInteger(start)||start<earliest||start>=deadline-60||v.minutes<0||v.minutes>720||v.margin<0||v.margin>30||!Number.isInteger(v.margin)||!Number.isInteger(v.minutes))return $('problem').textContent='Start nach '+clock(earliest,true)+' und vor '+clock(deadline)+' wählen. Zeitangaben prüfen.'
      const options={...o,reason:v.why,start,from:v.stop.id,done:[...t.done],duration:deadline-start,buffer:v.margin*60,blocked:[...blocked],rest:o.rest&&o.rest[0]>=start?o.rest:null,method:'auto'}
      calculate(options,true)
    }
  }
  draw(initial)
}
function compare(pool,o){
  const t=active,old=t.plan.rides.slice(t.cursor)
  modal('Neue Route prüfen','<p>Bisher geplant · '+coverage({rides:old},t.done)+' Linien inkl. Fortschritt · Ende '+clock(t.plan.rides.at(-1).arr)+'</p>'+pool.map((r,i)=>'<div class="option"><h3>'+r.coverage+' Linien inkl. Fortschritt · '+clock(r.rides.at(-1).arr)+'</h3><small>'+r.rides.length+' Fahrten · '+r.meters+' m zu Fuß · '+esc(r.method)+'</small>'+rideCard(r.rides[0])+'<button data-choice="'+i+'" class="'+(i===0?'primary':'')+'">Route übernehmen</button></div>').join('')+btn('keep','Bisherige Route behalten'))
  $('keep').onclick=close
  $('content').querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{
    t.prev={options:t.options,plan:t.plan,cursor:t.cursor,events:t.events||[]}
    t.events=[...(t.events||[]),{kind:o.reason||'move',at:Date.now(),stop:o.from}]
    t.options=o;t.plan=pool[+b.dataset.choice];t.cursor=0;choices=[]
    close();storeActive();renderPlan();drawTour();note('Resttour aktualisiert')
  })
}
let snoozed,checkId=0
async function advise(){
  const box=$('advice51'),r=currentRide(),t=active,seq=++checkId
  if(!box||!r||!hints()||page!=='tour'||document.hidden||snoozed===r)return
  const now=(Date.parse(today())-Date.parse(t.options.date))/86400000*86400+nowSec()
  const hint=reminder(t,now)
  box.hidden=!hint
  if(!hint)return
  box.replaceChildren()
  const message=document.createElement('span')
  message.textContent=hint.text
  box.append(message)
  const action=(text,fn)=>{
    const b=document.createElement('button')
    b.textContent=text;b.onclick=fn;box.append(b)
  }
  if(hint.kind!=='end')action('Resttour prüfen',()=>planAgain(r,hint.kind==='miss'?'miss':'delay'))
  action('Ausblenden',()=>{snoozed=r;box.hidden=true})
  if(hint.kind==='end')return
  const later=await job('later',{date:t.options.date,from:r.from.id,to:r.to.id,line:r.line,after:r.dep,deadline:t.options.start+t.options.duration,blocked:t.options.blocked||[]}).catch(()=>undefined)
  if(later===undefined||currentRide()!==r||page!=='tour'||document.hidden||seq!==checkId||snoozed===r)return
  message.textContent+=later===null?' Keine spätere Fahrt derselben Linie zwischen diesen Halten im Zeitfenster gefunden.':' Weitere Planabfahrt auf dieser Strecke um '+clock(later)+'.'
}
let prediction
async function warnCurrent(){
  const r=currentRide(),target=$('alert')
  advise()
  if(document.hidden||!r||!target||!active.started||active.ended||active.options.alerts!==true||page!=='tour')return
  if(dateAdd(active.options.date,Math.floor(r.dep/86400))!==today())return
  const minutes=Math.round((r.dep%86400-nowSec())/60)
  if(minutes>90)return
  target.hidden=false
  target.textContent=minutes<0?'Die planmäßige Abfahrt liegt zurück. Prüfe Live vor dem Umplanen.':'Live-Abfahrt wird geprüft …'
  if(minutes< -15)return
  try{
    const j=await api('dep?stop='+encodeURIComponent(r.from.id))
    if(document.hidden||currentRide()!==r||!target.isConnected||page!=='tour')return
    const row=matchRide(r,active.options.date,predictions(j))
    prediction=null
    if(!row){target.textContent='Keine eindeutige Live-Prognose. Es gilt der Fahrplan.';return}
    const next=active.plan.rides[active.cursor+1]
    if(!row.cancel)prediction={ride:r,delay:row.late,time:Date.now()}
    target.textContent=row.cancel?'Fahrt fällt aus.':('Live · '+(row.late>0?'+':'')+row.late+' min'+(next&&row.shift>next.slack?' · Nächster Umstieg gefährdet.':''))
    if(row.cancel||next&&row.shift>next.slack){
      const button=document.createElement('button')
      button.textContent='Resttour prüfen'
      button.onclick=()=>planAgain(r,row.cancel?'cancel':'delay')
      target.append(button)
    }
  }catch{if(currentRide()===r)prediction=null;target.textContent='Live nicht erreichbar. Fahrplanzeiten prüfen.'}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!dialog.open)warnCurrent()})
setInterval(()=>{if(!document.hidden&&!dialog.open)warnCurrent()},60000)
async function openLive(s){
  mapRequest++;notice();liveStop=s
  if(page==='live'){refreshLive();variant(s)}else go('live')
}
function nextLive(){
  $('liveNext').innerHTML=(active&&currentRide()?'<h3>Nächster Einstieg</h3>'+rideCard(currentRide())+btn('nxt','Zum Einstieg')+btn('liveConfirm','Fahrt bestätigen'):'')+'<div id="liveBoard"></div>'
  if($('nxt')){
    $('nxt').onclick=()=>openLive(currentRide().from)
    $('liveConfirm').onclick=()=>{active.started ||= Date.now();advance(true);nextLive()}
  }
  showBoard($('liveBoard'))
}
async function refreshLive(){
  const s=liveStop||currentRide()?.from||stop(configuration.from)
  if(!s)return
  liveStop=s
  const id=++liveRequest
  $('liveStop').innerHTML='<div class="between">'+btn('mapStop',esc(s.name),'quiet')+btn('reload',icon('refresh'))+'</div><div class="between"><small>#'+esc(s.id)+'</small>'+btn('useStop','Tourstart','quiet')+btn('useJourney','A nach B','quiet')+'</div>'
  $('reload').ariaLabel='Aktualisieren';$('reload').onclick=refreshLive
  $('mapStop').onclick=()=>{variant(s);reveal()}
  $('useJourney').onclick=()=>{trips.start(s);go('journey')}
  $('useStop').onclick=()=>{configuration.from=s.id;configLabels();go('plan');variant(s)}
  if($('deps').dataset.stop!==s.id||!$('deps').querySelector('[data-dep]'))$('deps').innerHTML='<div class="placeholder43"></div>'.repeat(3)
  $('deps').dataset.stop=s.id
  $('liveInfo').textContent='Abfahrten werden geladen …'
  try{
    const j=await api('dep?stop='+encodeURIComponent(s.id))
    if(id!==liveRequest)return
    const rows=predictions(j).slice(0,16)
    $('liveInfo').textContent=rows.length?(rows.some(x=>x.predicted)?'Live':'Fahrplan')+' · Stand '+localTime()+' · Winnipeg':'Keine Abfahrten gemeldet.'
    $('deps').innerHTML=rows.map((r,i)=>'<button class="dep" data-dep="'+i+'">'+tag(r.line)+'<span>'+esc(r.head)+'<small class="'+(r.cancel||r.late>0?'warn':'')+'">'+(r.cancel?'Fällt aus':!r.predicted?'Fahrplan':r.late>0?'+'+r.late+' min':r.late<0?r.late+' min':'Planmäßig')+'</small></span><b>'+esc(r.t.slice(11,16))+'</b></button>').join('')
    $('deps').querySelectorAll('button').forEach(b=>b.onclick=()=>{
      const r=rows[b.dataset.dep];variant(s,r.line,seconds(r.scheduled.slice(11,19)),r.scheduled.slice(0,10));reveal()
    })
    const next=currentRide()
    if(next&&next.from.id===s.id&&active.started&&dateAdd(active.options.date,Math.floor(next.dep/86400))===today()){
      const match=matchRide(next,active.options.date,rows)
      if(match&&(match.cancel||match.late>0)){
        $('liveInfo').innerHTML+=(match.cancel?' · Fahrt fällt aus':' · Verspätung '+match.late+' min')+btn('adapt','Resttour planen')
        $('adapt').onclick=()=>{go('tour');planAgain(next,match.cancel?'cancel':'delay')}
      }
    }
  }catch{
    if(id!==liveRequest)return
    $('liveInfo').textContent='Live nicht verfügbar. Lade Fahrplan …'
    const day=today()
    if(day<$('date').min||day>$('date').max){$('deps').replaceChildren();$('liveInfo').textContent='Kein gültiger Fahrplan für heute.';return}
    const rows=await job('departures',{date:day,id:s.id,sec:nowSec()}).catch(()=>[])
    if(id!==liveRequest)return
    $('liveInfo').textContent='Nur Fahrplan · Stand '+localTime()+(rows.length?'':' · keine Abfahrt in den nächsten 3 Stunden')
    $('deps').innerHTML=rows.map((r,i)=>'<button class="dep" data-dep="'+i+'">'+tag(r.line)+'<span>'+esc(r.head)+'<small>Fahrplan</small></span><b>'+clock(r.dep)+'</b></button>').join('')
    $('deps').querySelectorAll('button').forEach(b=>b.onclick=()=>{const r=rows[b.dataset.dep];variant(s,r.line,r.dep,day);reveal()})
  }
}
$('livePick').onclick=()=>pick('live',s=>{openLive(s)})
$('near').onclick=async()=>{
  const request=++mapRequest
  const button=$('near'),label=button.innerHTML
  button.disabled=true;button.textContent='Standort wird ermittelt …'
  try{
    const point=await locate()
    if(page==='live'&&request===mapRequest&&!dialog.open&&!document.hidden)await nearby(point,false,true,openLive)
  }catch(e){if(page==='live'&&request===mapRequest){notice(e.message);note(e.message)}}
  finally{button.disabled=false;button.innerHTML=label}
}
setInterval(()=>{if(page==='live'&&!document.hidden&&!dialog.open)refreshLive()},30000)
function download(t){
  const u=URL.createObjectURL(new Blob([JSON.stringify(t)],{type:'application/json'}))
  const a=document.createElement('a');a.href=u;a.download='Linienjagd-'+t.options.date+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(u),5000)
}
function rename(t){
  modal('Tour umbenennen','<input id="newName" maxlength="80" aria-label="Name" value="'+esc(t.name)+'">'+btn('ok','Speichern','primary'))
  $('ok').onclick=async()=>{
    if(!$('newName').value.trim())return
    t.name=$('newName').value.trim()
    if(active?.id===t.id)active.name=t.name
    await library.save(t);close();saves();renderPlan(selected);drawTour()
  }
}
function saves(){
  $('sync').hidden=!account
  $('syncInfo').textContent=account?status:'Gast · nur in diesem Browser. Exportiere ein Backup oder melde dich an.'
  const all=library.list()
  $('library').innerHTML=all.map((t,i)=>'<div class="option" data-saved="'+i+'"><h3>'+esc(t.name)+'</h3><small>'+fmt(t.options.date)+(t.kind==='journey'?' · A nach B':' · '+t.done.length+' gefahren · '+(t.ended?'Beendet':t.started?'Aktiv':'Geplant'))+'</small><div class="actions"><button data-act="open">Öffnen</button><button data-act="name">Name</button><button data-act="file">JSON</button><button data-act="delete">Löschen</button></div></div>').join('')||'<p>Neue Touren werden nach der Berechnung automatisch gespeichert.</p>'
  $('library').querySelectorAll('button').forEach(b=>b.onclick=async()=>{
    const t=all[b.closest('[data-saved]').dataset.saved]
    if(b.dataset.act==='file')return download(t)
    if(b.dataset.act==='name')return rename(t)
    if(b.dataset.act==='delete'){
      if(!confirm('Diese Tour aus deiner Bibliothek löschen?'))return
      await library.save(t,true)
      if(t.id===active?.id){active=null;view=example;choices=[];renderPlan(85)}
      return saves()
    }
    choices=[]
    if(t.kind==='journey'){check(t);trips.restore(t);go('journey');return}
    if(!t.plan.rides[0].path)t.plan=await job('path',{date:t.options.date,plan:t.plan,options:t.options,verify:true})
    await activate(t);go(t.started?'tour':'plan')
  })
}
$('import').onclick=()=>$('file').click()
$('file').onchange=async()=>{
  const f=$('file').files[0];$('file').value=''
  if(!f)return
  try{
    if(account&&!confirm('Die importierte Tour wird mit deinem Cloud-Konto synchronisiert. Fortfahren?'))return
    if(f.size>4500000)throw Error()
    const t=JSON.parse(await f.text())
    if(!t.schema&&t.itinerary&&t.options)Object.assign(t,{schema:5,name:'Import 4.0',plan:t.itinerary,done:[],cursor:0,log:[]})
    t.id=crypto.randomUUID();check(t)
    t.options.live=false;t.options.alerts=false
    if(t.initial)t.initial.alerts=false
    if(!Array.isArray(t.log)||!Number.isInteger(t.cursor)||t.cursor<0||t.cursor>t.plan.rides.length)throw Error()
    if(t.kind==='journey'){await library.save(t);saves();note('Verbindung importiert. Beim Öffnen wird neu gesucht.');return}
    t.prev=null
    if(t.initial&&(!Number.isFinite(t.initial.start)||!Array.isArray(t.initial.required)||!Array.isArray(t.initial.excluded)))throw Error()
    await load(t.options.date)
    if(t.done.some(id=>!lines.some(l=>l.id===id)))throw Error()
    t.plan=await job('path',{date:t.options.date,options:t.options,plan:t.plan,verify:true})
    choices=[];await activate(t,true);go(t.started?'tour':'plan');note('Fahrplan geprüft · Tour importiert')
  }catch{note('Import fehlgeschlagen. Prüfe Datei und Fahrplanversion.')}
}
$('sync').onclick=async()=>{await library.sync();saves()}
async function changeAccount(id){
  account=id||'';pinContext=null;const prefsReady=scope(account)
  $('user').textContent=account?'Konto':'Gast'
  try{if(account)localStorage.ljProfile=id;else localStorage.removeItem('ljProfile')}catch{}
  active=null;choices=[];view=example
  await library.load(account||'guest')
  if(account)await library.sync()
  let saved
  try{saved=library.items.get(localStorage.getItem('lj5:'+library.scope))?.tour}catch{}
  if(saved){
    try{
      if(!saved.plan.rides[0].path)saved.plan=await job('path',{date:saved.options.date,plan:saved.plan,options:saved.options,verify:true})
      await activate(saved)
    }catch{renderPlan(85);note('Gespeicherte Tour bitte in der Bibliothek prüfen.')}
  }else if(view)renderPlan(85)
  else for(const id of ['overview','itinerary'])$(id).replaceChildren()
  await prefsReady
  trips.init();if(page==='tour')drawTour();if(page==='live')nextLive();saves()
}
function accountDialog(){
  if(account){
    modal('Dein Konto','<p>Touren werden mit der Cloud abgeglichen. Gasttouren bleiben separat auf dem Gerät.</p><small>'+esc(status)+'</small>'+btn('localCopy','Gasttouren ins Konto kopieren','wide')+btn('out','Abmelden','wide')+btn('erase','Konto und Cloud-Daten löschen','wide danger'))
    $('localCopy').onclick=async()=>{
      const guests=new Library(()=>{});await guests.load('guest')
      for(const t of guests.list())await library.save({...t,id:crypto.randomUUID()})
      close();go('saves');note(guests.list().length+' Touren kopiert')
    }
    $('out').onclick=async()=>{
      await library.sync()
      if([...library.items.values()].some(x=>x.dirty))return note('Es stehen lokale Änderungen aus. Synchronisiere zuerst.')
      await api('logout','POST',undefined,account);await library.clearProfile();await changeAccount('');close();go('plan')
    }
    $('erase').onclick=async()=>{
      if(!confirm('Konto samt allen Cloud-Touren und lokalen Kontokopien dauerhaft löschen?'))return
      await library.queue;await api('account','DELETE',undefined,account);await library.clearProfile();await changeAccount('');close();go('plan')
    }
  }else{
    modal('Touren synchronisieren','<p>Im Gastmodus bleiben Touren in diesem Browser. Ein Konto synchronisiert gespeicherte Touren und Fortschritt über Cloudflare. Ein Sitzungscookie gilt 30 Tage. <a href="/info" target="_blank" rel="noopener">Datenschutz und Löschung</a>.</p>'+btn('create','Konto ohne E-Mail erstellen','primary')+'<label>Persönlicher Anmeldecode<input id="code" type="password" autocomplete="off" maxlength="64" placeholder="Code eingeben"></label>'+btn('login','Anmelden','wide')+'<p class="tip" id="authError">Wer den Code hat, hat Zugriff auf dein Konto. Es gibt keine Wiederherstellung per E-Mail.</p>')
    for(const action of ['create','login'])$(action).onclick=async()=>{
      $('create').disabled=$('login').disabled=true
      try{
        const r=await api(action,'POST',action==='login'?$('code').value.trim().toLowerCase():undefined)
        if(r.code){
          modal('Anmeldecode sichern','<p>Bewahre diesen Code privat in einem Passwortmanager auf. Er wird nur jetzt angezeigt. Ohne ihn lässt sich das Konto nicht wiederherstellen.</p><textarea id="key" rows="3" readonly aria-label="Dein Anmeldecode">'+esc(r.code)+'</textarea>'+btn('copy','Kopieren')+btn('secured','Code gesichert','primary'))
          $('copy').onclick=async()=>{await navigator.clipboard.writeText(r.code);$('copy').textContent='Kopiert'}
          $('secured').onclick=()=>{close();accountDialog()}
        }else close()
        await changeAccount(r.profile);go('saves')
      }catch(e){if($('authError')){$('authError').textContent=e.message;$('create').disabled=$('login').disabled=false}else error(e)}
    }
  }
}
$('profile').onclick=accountDialog
$('findPlace').onclick=()=>{go('journey');if(booted)trips.chooseTarget()}
$('about').onclick=()=>modal('Datenquellen','<p>Linienjagd · 5.1 · Assist · Winnipeg Transit, GTFS vom 14.12.2026. Fahrplanzeiten können abweichen. Ohne On-Request 101–112. Die Suche liefert überprüfte Vorschläge, keine Garantie für das Optimum.</p><p>Orte und Fußwege werden auf dem Gerät gesucht. Standort nur auf Wunsch. Live-Updates enden beim Verlassen der Ansicht oder im Hintergrund. GPS-Punkte werden beim Speichern durch Haltestellen ersetzt. Zuletzt gewählte Orte und Favoriten bleiben im Browser. Die explizite Adresssuche sendet deine Eingabe an Open Data Winnipeg. Live-Abfragen senden die Haltenummer an Winnipeg Transit. Straßenkarten laden sichtbare Kacheln von OpenStreetMap.</p><p>Gasttouren liegen auf diesem Gerät. Kontotouren und der Fahrtenverlauf werden auf Cloudflare gespeichert. Sitzungen laufen nach 30 Tagen ab. Export und Löschen sind unter Gespeichert und Konto möglich.</p><a href="/info" target="_blank" rel="noopener">Datenschutz, Assist und Kontakt</a> · <a href="/LICENCE.txt">PDDL 1.0</a> · <a href="/THIRD_PARTY_NOTICES.md">Weitere Lizenzen</a><p>Orte und Wege © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap-Mitwirkende</a>, ODbL 1.0, Stand 29.12.2026. Eingänge, Querungen und Zugänglichkeit vor Ort prüfen. <a href="/places.json" download>Orte</a> · Wegenetz <a href="/walk-0.bin" download>1</a> / <a href="/walk-1.bin" download>2</a></p>')
function go(k){
  if(!keys.includes(k))k='plan'
  if(!booted){location.hash=k;return}
  if(dialog.open&&onCancel){onCancel();close()}
  variantId++;mapRequest++;notice();position(null)
  if(k!=='journey')trips.leave()
  page=k
  document.body.dataset.page=k
  $('analysis').hidden=k!=='stats'
  $('jResult').hidden=k!=='journey'
  $('overview').hidden=$('itinerary').hidden=['journey','stats','network'].includes(k)
  for(const key of keys)$(key).hidden=k!==key
  document.querySelectorAll('[data-page]').forEach(b=>{if(b.dataset.page===k)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')})
  $('title').textContent=names[keys.indexOf(k)]
  if(location.hash!=='#'+k)history.pushState(null,'','#'+k)
  world(k==='network',stops)
  if(k==='network')reveal()
  else if(k==='journey')trips.show()
  else if(view)focusRide(k==='tour'&&currentRide()?active.cursor:selected,false)
  if(k==='tour')drawTour()
  if(k==='live'){nextLive();refreshLive()}
  else liveRequest++
  if(k==='saves'){saves();if(account)library.sync().then(saves)}
  if(k==='live'&&liveStop)variant(liveStop)
  window.scrollTo(0,0)
}
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>go(b.dataset.page))
window.onhashchange=()=>go(location.hash.slice(1))
window.ononline=()=>library.sync()
async function init(){
  const box=$('opening')
  box.innerHTML='<b>Linienjagd</b>'+routeMotion()+'<small>Winnipeg · Fahrplan laden</small>'
  box.hidden=false;stage(box,1)
  const initialPage=location.hash.slice(1)
  const session=api('account').catch(()=>({}))
  const networkReady=load($('date').value)
  networkReady.catch(()=>{})
  const sample=await fetch('/example.json').then(r=>r.json()).catch(()=>null)
  stage(box,2)
  if(sample?.options&&sample?.plan?.rides?.length){
    sample.options.network=version
    example={...sample,schema:5,done:[],name:'Beispieltour',log:[],cursor:0}
    view=example
  }
  try{manual=JSON.parse(localStorage.lj5manual||'[]')}catch{}
  try{
    await networkReady
    stage(box,4)
    const current=await session
    await changeAccount(current.profile)
    stage(box,6)
  }catch(e){
    if(!stops.length){box.innerHTML='<b>Fahrplan nicht geladen</b><small>'+esc(e.message)+'</small><button id="restart43">Erneut laden</button>';$('restart43').onclick=()=>location.reload();return}
    note(e.message)
  }
  box.hidden=true
  booted=true;go(location.hash.slice(1)||initialPage)
}
init().catch(e=>{
  const box=$('opening')
  box.hidden=false
  box.innerHTML='<b>Start unterbrochen</b><small>'+esc(e.message)+'</small><button id="restart43">Erneut laden</button>'
  $('restart43').onclick=()=>location.reload()
})
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js?release=510',{updateViaCache:'none'}).catch(()=>{})

const assistContext={
  async compare(a,from,to,report){
    if((from.id&&from.id===to.id)||(from.lat===to.lat&&from.lon===to.lon))throw Error('Unterschiedliche Halte wählen.')
    const options={network:version,from,to,via:[],date:a.date,at:a.time?seconds(a.time):nowSec(),goal:a.goal,
      changes:num('changes'),speed:a.speed??num('jSpeed'),limit:a.limit??num('jWalk'),buffer:a.buffer*60,
      arrive:!!a.arrive,accessible:$('accessible').checked,estimate:$('estimates').checked,live:false,blocked:[],reorder:false}
    return job('journey',{date:a.date,options},p=>report(p.label))
  },
  seconds,pin:()=>pinContext,
  remaining:()=>{
    const done=new Set(active?.done||manual)
    const open=(active?.network||lines).filter(l=>!done.has(l.id)&&!active?.options.excluded.includes(l.id))
    return open.length?open.length+' offen · '+open.slice(0,8).map(l=>l.name).join(', ')+(open.length>8?' …':''):'Alle ausgewählten Linien sind abgehakt.'
  },
  summary:()=>{
    const done=new Set(active?.done||manual)
    const all=(active?.network||lines).filter(l=>!active?.options.excluded.includes(l.id))
    const left=all.filter(l=>!done.has(l.id))
    const ride=currentRide()
    return (all.length-left.length)+' / '+all.length+' Linien'+(ride&&!active.ended?' · Nächste Fahrt '+ride.line+' um '+clock(ride.dep):'')+(pinContext?' · Kartenpunkt verfügbar':'')
  },
  onPrefs(){if(page==='tour')drawTour()},
  modal,close,note,locate,today,tomorrow:()=>dateAdd(today(),1),ready:()=>booted,stops:()=>stops,start:()=>configuration.from,
  storage:()=>account?'Speicherort · Konto und Gerät':'Speicherort · nur dieses Gerät',
  async execute(a,{from,to}){
    switch(a.action){
      case 'route':go('journey');return trips.command(a,from,to)
      case 'challenge':
        go('plan')
        $('date').value=a.date;$('start').value=a.time
        $('buffer').value=a.buffer;$('goal').value=a.goal
        if(a.hours)$('hours').value=a.hours
        if(a.speed){$('speed').value=a.speed;$('limit').value=a.limit}
        await load(a.date)
        configuration.from=from.id;configuration.to=to?.id||'';configLabels()
        if($('setup').reportValidity())return calculate(settings())
        return
      case 'departures':return from?openLive(from):go('live')
      case 'missed':
        if(page==='journey'&&$('missed'))return $('missed').click()
        if(active&&currentRide()){go('tour');return planAgain()}
        return note('Öffne zuerst eine Verbindung oder eine aktive Challenge.')
      case 'remaining':{
        const done=new Set(active?.done||manual)
        const left=(active?.network||lines).filter(l=>!done.has(l.id)&&!active?.options.excluded.includes(l.id))
        return modal(left.length+' Linien offen','<p>Für den aktuellen Fahrtag und deine Auswahl</p><div class="aChips">'+left.map(l=>tag(l.name||l.id)).join('')+'</div>')
      }
      case 'save':
        if(page==='journey'&&$('saveTrip'))return $('saveTrip').click()
        if(page==='journey'||!active)return note('Zuerst eine eigene Tour berechnen oder eine Verbindung auswählen.')
        await storeActive();return note(status)
      case 'account':return accountDialog()
      case 'light':case 'dark':
        go('network')
        if(document.body.classList.contains('daynet')!==(a.action==='light'))$('netTheme').click()
        return
      case 'map':return go('network')
      case 'archive':return go('saves')
      case 'planner':return go('plan')
      case 'stats':case 'journey':case 'tour':return go(a.action)
    }
  }
}
assistant(assistContext)
ultra(assistContext)
