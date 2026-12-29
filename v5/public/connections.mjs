import {$,esc,icon,clock,short} from './icons.mjs'
import {api} from './storage.mjs'
import {showMap,showPoints,reveal,pickPoint} from './map.mjs'
import {dateShift,version} from './journey.mjs'
import {parsePlans} from './street.mjs'
const minutes=s=>Math.ceil(s/60)+' min'
const badge=x=>'<strong class="line">'+esc(x)+'</strong>'
const label=p=>p.id?short(p.name)+' · #'+p.id:p.name
const num=id=>Number($(id).value)
const point=p=>p.id?{id:p.id}:{lat:p.lat,lon:p.lon}
const walkText=w=>w?'<p class="walkText">'+w.meters+' m zu Fuß · '+minutes(w.seconds)+(w.kind==='estimate'?' · geschätzt':'')+'</p>':''
export function connections(ctx){
  const {modal,close,note,job,stops,openLive,today,seconds,nowSec,library}=ctx
  let points=[],mode='depart',plans=[],chosen=0,leg=0,opts,generation=0,stamp=0,following=false
  const here=()=>!$('journey').hidden
  const status=s=>$('jStatus').textContent=s
  function preview(){
    if(here())showPoints(points.filter(Boolean))
  }
  function reset(){
    generation++;stamp++;plans=[];following=false;opts=null
    pickPoint(null);$('jOptions').replaceChildren();$('jResult').replaceChildren()
    $('findRoute').disabled=false
    status($('estimates').checked?'Schätzungen können Hindernisse übersehen. Wege vor Ort prüfen.':'Nur Wege im Straßennetz oder Umstiege am selben Halt.')
    preview()
  }
  function setMode(v){
    mode=v
    $('jDate').disabled=$('jClock').disabled=mode==='now'
    $('jTime').hidden=mode==='now'
    for(const b of $('timing').children)b.setAttribute('aria-pressed',b.dataset.time===mode)
  }
  function drawPoints(){
    $('jPoints').innerHTML=points.map((p,i)=>'<div><button type="button" data-point="'+i+'"><i class="dot '+(i===points.length-1?'end':'')+'"></i><span><small>'+(i===0?'Start':i===points.length-1?'Ziel':'Zwischenhalt '+i)+'</small><b>'+esc(p?label(p):'Ort auswählen')+'</b></span>'+icon('chevron')+'</button>'+(i&&i<points.length-1?'<button type="button" class="quiet" aria-label="Zwischenhalt entfernen" data-remove="'+i+'">'+icon('close')+'</button>':'')+'</div>').join('')
    $('addVia').hidden=points.length>=6
    $('orderLabel').hidden=points.length<4
    $('jPoints').querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{points.splice(+b.dataset.remove,1);drawPoints();reset()})
    $('jPoints').querySelectorAll('[data-point]').forEach(b=>b.onclick=()=>pick(+b.dataset.point))
  }
  function pick(i,insert=false){
    const via=insert||i>0&&i<points.length-1
    const set=p=>{
      close()
      if(insert)points.splice(i,0,p);else points[i]=p
      drawPoints();reset()
    }
    modal(via?'Zwischenhalt':i?'Ziel wählen':'Start wählen',
      '<input type="search" id="placeQuery" autocomplete="off" placeholder="Halt, Nummer'+(via?'':' oder Adresse')+'" aria-label="Ort suchen">'+
      (via?'<small>Der Bus kann den Halt auch ohne Umstieg passieren.</small>':'<div class="actions"><button id="pinPoint">'+icon('pin')+'Karte</button><button id="address">Adresse suchen</button></div><small>Adresssuche mit Hausnummer über Open Data Winnipeg. Nur beim Antippen wird die Eingabe gesendet.</small><div class="stoplist" id="addresses"></div>')+
      '<div class="stoplist" id="placeHits"></div>')
    const input=$('placeQuery')
    let request=0
    function hits(){
      request++
      if($('addresses'))$('addresses').replaceChildren()
      const q=input.value.trim().toLowerCase().replace(/^#/,'')
      const list=q?stops().filter(p=>p.id.includes(q)||q.split(/\s+/).every(w=>p.name.toLowerCase().includes(w))).sort((a,b)=>Number(b.id===q)-Number(a.id===q)).slice(0,60):
        ['20245','10907','10562','10823','10001'].map(id=>stops().find(p=>p.id===id)).filter(Boolean)
      $('placeHits').innerHTML=list.map((p,k)=>'<button data-hit="'+k+'">'+esc(p.name)+'<small>#'+esc(p.id)+'</small></button>').join('')||'<small>Kein passender Halt.</small>'
      $('placeHits').querySelectorAll('button').forEach(b=>b.onclick=()=>set(list[b.dataset.hit]))
    }
    input.oninput=hits;hits();input.focus()
    if(via)return
    $('pinPoint').onclick=()=>{
      close();reset()
      pickPoint(p=>{
        if(p.lat<49.68||p.lat>50.08||p.lon< -97.5||p.lon> -96.88){preview();return note('Punkt innerhalb von Winnipeg wählen.')}
        set(p);$('journey').scrollIntoView({block:'nearest'})
      })
      status('Tippe auf eine Position in Winnipeg.')
    }
    $('address').onclick=async()=>{
      const tag=++request,box=$('addresses')
      if(!/^\d.{2,}/.test(input.value.trim())){box.textContent='Hausnummer und Straße eingeben.';return}
      box.textContent='Suche läuft …'
      try{
        const {items}=await api('address','POST',input.value.trim())
        if(tag!==request)return
        box.innerHTML=items.map((p,i)=>'<button data-index="'+i+'">'+esc(p.name)+icon('pin')+'</button>').join('')||'Keine passende Adresse gefunden.'
        box.querySelectorAll('button').forEach(b=>b.onclick=()=>set(items[b.dataset.index]))
      }catch{if(tag===request)box.textContent='Adresssuche nicht verfügbar. Haltestelle oder Karte verwenden.'}
    }
  }
  function read(){
    const date=mode==='now'?today():$('jDate').value,at=mode==='now'?nowSec():seconds($('jClock').value)
    if(date<$('jDate').min||date>$('jDate').max)throw Error('Datum außerhalb des Fahrplans.')
    if(points.length<2||points.some(x=>!x))throw Error('Bitte Start und Ziel wählen.')
    if(new Set(points.map(p=>p.id||p.lat+','+p.lon)).size!==points.length)throw Error('Unterschiedliche Halte und Punkte wählen.')
    return {date,at,from:points[0],to:points.at(-1),via:points.slice(1,-1),reorder:points.length>=4&&$('reorder').checked,
      arrive:mode==='arrive',speed:num('jSpeed'),goal:$('jGoal').value,limit:num('jWalk'),changes:num('changes'),buffer:num('jBuffer')*60,
      accessible:$('accessible').checked,estimate:$('estimates').checked,live:$('jLive').checked,network:version}
  }
  async function search(blocked=[],preferred=null){
    let o
    try{o={...read(),blocked}}catch(e){return status(e.message)}
    plans=[];stamp++;following=false
    $('jOptions').replaceChildren();$('jResult').replaceChildren()
    preview()
    const id=++generation
    $('findRoute').disabled=true;status('Verbindungen werden geprüft …')
    try{
      let result=[]
      if(!o.reorder&&navigator.onLine){
        try{
          const payload={date:o.date,at:o.at,arrive:o.arrive,speed:o.speed,from:point(o.from),to:point(o.to),via:o.via.map(point)}
          const data=await api('route','POST',JSON.stringify(payload))
          if(data.available)result=parsePlans(data.plans,o)
        }catch{ /* the local timetable stays available */ }
      }
      if(id!==generation)return
      if(!result.length)result=await job('journey',{date:o.date,options:o})
      if(id!==generation)return
      if(!result.length)throw Error('Keine passende Verbindung in sechs Stunden. Umstiege, Gehwege oder Uhrzeit ändern.')
      opts=o;plans=result;leg=0;following=false
      const signature=p=>p.rides.map(r=>[r.trip,r.dep,r.from.id,r.to.id].join('/')).join('|')
      const match=preferred?plans.findIndex(p=>signature(p)===signature(preferred)):0
      chosen=Math.max(0,match)
      if(match<0)note('Gespeicherte Fahrt nicht gefunden. Neue Vorschläge anzeigen.')
      status(result.length+' '+(result.length===1?'Verbindung':'Verbindungen')+' · '+(result[0].source==='OTP'?'Straßennetz + Fahrplan':'Lokaler Fahrplan · ohne Straßenrouting'))
      if(here()){drawOptions();drawRoute(true);if(innerWidth<900)$('jOptions').scrollIntoView({block:'start'})}
    }catch(e){if(id===generation)status(e.message)}
    finally{if(id===generation)$('findRoute').disabled=false}
  }
  function drawOptions(){
    const min=key=>Math.min(...plans.map(p=>p[key]))
    $('jOptions').innerHTML=plans.map((p,i)=>{
      const reason=p.duration===min('duration')?'Kürzeste Fahrtdauer':p.transfers===min('transfers')?'Wenig Umstiege':p.meters===min('meters')?'Kurzer Fußweg':'Alternative'
      return '<button class="choice" aria-pressed="'+(chosen===i)+'" data-result="'+i+'"><span class="between"><b>'+clock(p.dep)+' – '+clock(p.arr)+'</b>'+minutes(p.duration)+'</span><span class="routeBadges">'+p.rides.map(r=>badge(r.line)).join(icon('chevron'))+'</span><small>'+reason+' · '+p.meters+' m zu Fuß'+(p.estimated?' (ca.)':'')+' · '+p.transfers+' × umsteigen</small></button>'
    }).join('')
    $('jOptions').querySelectorAll('button').forEach(b=>b.onclick=()=>{chosen=+b.dataset.result;leg=0;following=false;drawOptions();drawRoute(true);reveal()})
  }
  function focus(i,whole=false){
    leg=i
    const p=plans[chosen]
    showMap(p.rides,i,j=>{leg=j;drawRoute(false)},openLive,false,p.exit,whole)
    $('jResult').querySelectorAll('[data-leg]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.leg===i))
  }
  function drawRoute(whole=false){
    const p=plans[chosen]
    if(!p)return preview()
    $('jResult').innerHTML='<div class="between"><h2>'+clock(p.dep)+' – '+clock(p.arr)+'</h2><button id="saveTrip">'+icon('bookmark')+'Speichern</button></div><small>'+esc(opts.date)+' · '+minutes(p.duration)+' · '+(p.source==='OTP'?'OpenTripPlanner':'Winnipeg Transit · GTFS')+'</small>'+
      (p.estimated?'<p class="warn">Gehwege sind geschätzt. Querungen und Hindernisse prüfen.</p>':'')+
      '<div id="journeySteps">'+p.rides.map((r,i)=>walkText(r.walk)+'<article class="leg"><button data-leg="'+i+'"><time>'+clock(r.dep)+'</time>'+badge(r.line)+'<span><b>'+esc(r.from.name)+'</b><small>'+esc(r.head)+' · '+(r.stops.length-1)+' Halte</small><small>Bis '+esc(r.to.name)+' · '+clock(r.arr)+'</small>'+(i?'<small class="'+(r.slack<120?'warn':'')+'">'+Math.floor(r.slack/60)+' min '+r.slack%60+' s Reserve nach Puffer</small>':'')+'</span></button><button class="quiet" aria-label="Abfahrten '+esc(r.line)+'" data-jlive="'+i+'">'+icon('signal')+'</button></article>').join('')+walkText(p.exit)+'</div>'+
      '<div class="actions"><button id="follow" class="primary">'+(following?(leg===p.rides.length-1?'Am Ziel':'Nächste Fahrt'):'Fahrt begleiten')+'</button><button id="missed">Bus verpasst</button></div><p class="tip" role="status" id="watch"></p>'
    focus(leg,whole)
    $('jResult').querySelectorAll('[data-leg]').forEach(b=>b.onclick=()=>{leg=+b.dataset.leg;drawRoute();reveal()})
    $('jResult').querySelectorAll('[data-jlive]').forEach(b=>b.onclick=()=>openLive(p.rides[b.dataset.jlive].from))
    $('follow').onclick=()=>{
      if(!following)following=true
      else if(leg===p.rides.length-1){following=false;leg=0;note('Fahrt beendet')}
      else leg++
      drawRoute();reveal()
    }
    $('missed').onclick=()=>{
      const r=p.rides[leg],dayIndex=Math.floor(r.dep/86400)
      const day=dateShift(opts.date,dayIndex)
      const depart=Math.ceil(Math.max(r.dep+1,day===today()?nowSec()+dayIndex*86400:r.dep+1)/60)*60
      reroute(r.from,depart,leg,[...opts.blocked,(r.serviceDate||day.replaceAll('-',''))+'/'+r.trip])
    }
    $('saveTrip').onclick=async()=>{
      const id=crypto.randomUUID()
      const t={schema:5,kind:'journey',id,name:short(opts.from.name)+' → '+short(opts.to.name),done:[],log:[],cursor:0,
        options:{...opts,excluded:[],required:[],start:p.dep,duration:p.duration},plan:{...p,total:p.rides.length}}
      await library.save(t)
      note(ctx.savedStatus())
    }
    watch()
  }
  function reroute(stop,depart,completed,blocked){
    const nextDate=dateShift(opts.date,Math.floor(depart/86400))
    if(nextDate<$('jDate').min||nextDate>$('jDate').max)return note('Keine Fahrplandaten für diesen Tag.')
    const visited=new Set(plans[chosen].rides.slice(0,completed).flatMap(x=>x.stops.map(s=>s.id)))
    points=[stop,...opts.via.filter(x=>x.id!==stop.id&&!visited.has(x.id)),opts.to]
    $('jDate').value=nextDate
    $('jClock').value=clock((depart+86400)%86400).slice(0,5)
    setMode('depart');drawPoints()
    reset();search(blocked)
  }
  async function watch(){
    const p=plans[chosen],box=$('watch')
    if(!p||!box||!here())return
    const r=p.rides[leg],id=++stamp,day=dateShift(opts.date,Math.floor(r.dep/86400))
    box.textContent='Nach Fahrplan · '+clock(r.dep)+' ab #'+r.from.id
    if(!opts.live||day!==today()||Math.abs(nowSec()-(r.dep+86400)%86400)>5400)return
    try{
      const info=await api('dep?stop='+encodeURIComponent(r.from.id))
      if(id!==stamp||!here())return
      const row=info.stopSchedule?.routeSchedules?.filter(x=>String(x.route.number||x.route.key)===r.line)
        .flatMap(x=>x.scheduledStops||[]).find(x=>x.times?.departure?.scheduled?.slice(0,16)===day+'T'+clock(r.dep).slice(0,5))
      if(!row)return
      if(String(row.cancelled)==='true'){box.textContent='Fahrt fällt aus. Mit „Bus verpasst“ neu planen.';return}
      const time=row.times.departure,late=(Date.parse(time.estimated)-Date.parse(time.scheduled))/1000
      if(Number.isFinite(late))box.textContent='Live · '+time.estimated.slice(11,16)+' ab #'+r.from.id+' · Stand '+clock(nowSec())+(late>p.rides[leg+1]?.slack?' · Anschluss gefährdet. Alternative prüfen.':'')
      if(late>p.rides[leg+1]?.slack){
        const alternative=document.createElement('button')
        alternative.className='quiet'
        alternative.textContent='Alternative ab '+short(r.to.name)+' suchen'
        alternative.onclick=()=>reroute(r.to,Math.ceil((r.arr+late+opts.buffer)/60)*60,leg+1,opts.blocked)
        box.append(alternative)
      }
    }catch{if(id===stamp)box.textContent+=' · Live nicht erreichbar.'}
  }
  setInterval(()=>{if(!document.hidden&&here())watch()},45000)
  $('finder').onsubmit=e=>{e.preventDefault();search()}
  $('finder').onchange=reset
  $('addVia').onclick=()=>pick(points.length-1,true)
  $('swap').onclick=()=>{points.reverse();drawPoints();reset()}
  for(const b of $('timing').children)b.onclick=()=>{setMode(b.dataset.time);reset()}
  function init(){
    for(const id of ['estimates','reorder','accessible'])$(id).checked=false
    points=['20245','10907'].map(id=>stops().find(p=>p.id===id))
    $('jDate').value=$('date').value;$('jClock').value=$('start').value
    setMode('depart');drawPoints();reset()
  }
  function show(){
    if(!points.length||points.some(p=>!p))init()
    if(plans.length){drawOptions();drawRoute(!following)}else preview()
  }
  function restore(t){
    const o=t.options
    points=[o.from,...o.via,o.to]
    setMode(o.arrive?'arrive':'depart')
    for(const [id,v] of Object.entries({jClock:clock(o.at),jDate:o.date,jBuffer:o.buffer/60,jWalk:o.limit,jSpeed:o.speed,jGoal:o.goal,changes:o.changes}))$(id).value=v
    for(const [id,v] of Object.entries({jLive:o.live,estimates:o.estimate,accessible:o.accessible,reorder:o.reorder}))$(id).checked=!!v
    drawPoints();reset();search(o.blocked||[],t.plan)
  }
  return {show,init,restore,leave(){stamp++;pickPoint(null)},start(p){if(!points.length)init();points[0]=p;drawPoints();reset()}}
}
