import {placePicker} from './places.mjs'
import {locate,tracker,withoutGPS} from './location.mjs'
import {routeMotion,stage} from './motion.mjs'
import {predictions,outlook,guidance,relativeNow} from './guidance.mjs'
import {$,esc,icon,clock,short} from './icons.mjs'
import {api} from './storage.mjs'
import {showMap,showPoints,reveal,pickPoint,position,zoomWalk,followGPS} from './map.mjs'
import {dateShift,version} from './journey.mjs'
import {parsePlans} from './street.mjs'
const minutes=s=>Math.ceil(s/60)+' min'
// Round the door-to-door interval outwards so leaving on the displayed minute
// allows the entire walk. Keep scheduled boarding times unchanged.
const windowText=p=>{
  const dep=Math.floor(p.dep/60)*60,arr=Math.ceil(p.arr/60)*60
  return {range:clock(dep)+' – '+clock(arr),length:minutes(arr-dep)}
}
const badge=x=>'<strong class="line">'+esc(x)+'</strong>'
const label=p=>p.id?short(p.name)+' · #'+p.id:p.name+(p.address?' · '+p.address:p.gps?' · ± '+p.accuracy+' m':'')
const num=id=>Number($(id).value)
const point=p=>p.id?{id:p.id}:{lat:p.lat,lon:p.lon}
const walkText=(w,i)=>w?'<button class="walkText" data-walk="'+i+'">'+icon('walk')+'<span><b>'+w.meters+' m zu Fuß · '+minutes(w.seconds)+'</b><small>'+(w.via?'Über '+esc(w.via.name)+' · bis ':'Bis ')+esc(short(w.to.name))+(w.kind==='estimate'?' · geschätzt':w.access?' · davon ca. '+w.access+' m Zugang geschätzt':'')+'</small></span>'+icon('chevron')+'</button>':''
export function connections(ctx){
  const {modal,close,note,job,stops,openLive,today,seconds,nowSec,library}=ctx
  const liveInfo=new Map()
  let points=[],mode='depart',plans=[],chosen=0,leg=0,opts,generation=0,stamp=0,following=false
  const here=()=>!$('journey').hidden
  const status=s=>$('jStatus').textContent=s
  function preview(){
    if(here()){
      showPoints(points.filter(Boolean))
      position(fix||points.find(p=>p?.gps)||null)
      geoPanel()
    }
  }
  function reset(){
    problem=''
    generation++;stamp++;plans=[];awaySince=0;liveInfo.clear();$('jMotion').hidden=true;following=false;opts=null
    pickPoint(null);$('jOptions').replaceChildren();$('jResult').replaceChildren()
    $('findRoute').disabled=false
    status($('estimates').checked?'Schätzungen können Hindernisse übersehen. Wege vor Ort prüfen.':'Fußwege über das Wegenetz. Zugänge zu Gebäuden und Halten sind angenähert.')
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
    $('orderLabel').hidden=points.length<4||points.slice(1,-1).some(p=>!p.id)
    if($('orderLabel').hidden)$('reorder').checked=false
    $('jPoints').querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{points.splice(+b.dataset.remove,1);drawPoints();reset()})
    $('jPoints').querySelectorAll('[data-point]').forEach(b=>b.onclick=()=>pick(+b.dataset.point))
  }
  let fix=null,follow=false,locating=false,fixRevision=0,controls='',problem='',awaySince=0
  const tracking=tracker(p=>{
    if(!here()||document.hidden){stopLive();return}
    const first=!fix
    fix=p;problem=''
    position(p,first&&follow)
    geoPanel()
  },e=>{stopLive();problem=e.message;geoPanel();note(problem)})
  function stopLive(){
    fixRevision++;locating=false;tracking.stop();fix=null;follow=false;awaySince=0;followGPS(false);position(null);geoPanel()
  }
  function geoPanel(){
    const panel=$('geoPanel')
    panel.hidden=!here()
    $('hereRoute').disabled=locating
    const msg=locating?'Standort wird ermittelt …':problem||(fix?'Genauigkeit ± '+fix.accuracy+' m'+(fix.accuracy>100?' · ungenau':''):tracking.running?'Suche Standort …':'')
    const p=plans[chosen],ride=p?.rides[leg]
    const trip=fix&&ride?guidance(fix,p,leg):null
    if(!trip?.away||!following)awaySince=0
    else if(!awaySince)awaySince=Date.now()
    const deviation=awaySince&&Date.now()-awaySince>=12000
    const phase=ride&&following?'Etappe '+(leg+1)+' von '+p.rides.length+' · Linie '+ride.line:''
    const detail=deviation?'Abseits der Route. Ab hier neu planen?':trip?trip.remaining!=null&&following?(trip.remaining?'Noch ca. '+trip.remaining+' Halte':'Ausstieg in der Nähe'):trip.meters+' m Luftlinie bis '+short(ride.to.name):''
    const text=[phase,msg,detail].filter(Boolean).join(' · ')
    const state=[tracking.running,!!fix,!!p,locating,follow].join('/')
    if(state===controls&&$('accuracy')){$('accuracy').textContent=text;return}
    controls=state
    panel.innerHTML='<div class="geoControls"><button id="track" aria-pressed="'+tracking.running+'">'+icon('locate')+(tracking.running?'Live beenden':'Live-Standort')+'</button>'+
      (fix?'<button id="recenter" aria-pressed="'+follow+'">'+icon('near')+(follow?'Folgen an':'Mir folgen')+'</button>':'')+
      (p||fix?'<button id="routeHere" '+(locating?'disabled':'')+'>'+icon('refresh')+(p?'Ab hier neu planen':'Ab hier starten')+'</button>':'')+'</div>'+
      '<small id="accuracy" role="status">'+esc(text)+'</small>'
    $('track').onclick=()=>{
      problem=''
      if(tracking.running){stopLive();return}
      follow=true;followGPS(true);tracking.start();geoPanel()
    }
    if(fix)$('recenter').onclick=()=>{follow=!follow;followGPS(follow);if(follow){position(fix,true);reveal()}geoPanel()}
    if($('routeHere'))$('routeHere').onclick=routeHere
  }
  function remaining(p,n){
    const completed=p.rides.slice(0,n)
    const ids=new Set(completed.flatMap(r=>r.stops.map(s=>s.id)))
    return opts.via.filter(x=>x.id?!ids.has(x.id):!completed.some(r=>r.walk?.via?.lat===x.lat&&r.walk?.via?.lon===x.lon))
  }
  async function routeHere(){
    if(locating)return
    const token=++fixRevision,p=plans[chosen],revision=generation
    problem='';locating=true;geoPanel();status('Standort wird ermittelt …')
    try{
      const hereNow=await locate()
      if(token!==fixRevision||revision!==generation||p!==plans[chosen]||!here()||document.hidden)return
      points=[hereNow,...(p?remaining(p,leg):points.slice(1,-1)),points.at(-1)]
      const blocked=opts?.blocked||[]
      setMode('now');drawPoints();reset()
      if(hereNow.accuracy>100){status('Position nur auf ± '+hereNow.accuracy+' m genau. Bitte prüfen und „Verbindungen suchen“ antippen.');return}
      search(blocked)
    }catch(e){if(token===fixRevision){problem=e.message;status(problem);note(e.message)}}
    finally{if(token===fixRevision){locating=false;geoPanel()}}
  }
  $('hereRoute').onclick=routeHere
  window.addEventListener('pagehide',stopLive)
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){stamp++;if(tracking.running||locating)stopLive()}
    else if(here()&&plans.length)watch()
  })
  function setPoint(key,p){
    if(!points.length)init()
    if(key==='via'){
      if(points.length>=6)return note('Bis zu vier Zwischenziele möglich.')
      points.splice(points.length-1,0,p)
    }else points[key==='from'?0:points.length-1]=p
    if(key==='from'&&p.gps)setMode('now')
    problem='';drawPoints();reset()
    status('Punkt übernommen. Zweiten Ort wählen oder direkt suchen.')
    $('journey').scrollIntoView({block:'start'})
  }
  function pick(i,insert=false){
    const via=insert||i>0&&i<points.length-1
    function set(p){
      if(insert)points.splice(i,0,p);else points[i]=p
      problem=''
      if(p.gps&&i===0)setMode('now')
      drawPoints();reset()
      if(p.gps){position(p);status('Standort übernommen · ± '+p.accuracy+' m'+(p.accuracy>100?' · Position auf der Karte prüfen.':''))}
    }
    placePicker({modal,close,note,stops:stops(),title:via?'Zwischenhalt':i?'Ziel wählen':'Start wählen',
      gps:!via,origin:points[i?0:points.length-1],select:set,onMap:()=>{
        reset()
        pickPoint(p=>{
          if(p.lat<=49.68||p.lat>=50.08||p.lon<=-97.5||p.lon>=-96.88){preview();return note('Punkt innerhalb von Winnipeg wählen.')}
          if(via&&p.gps){preview();return note('Für den Zwischenhalt einen Punkt auf der Karte wählen.')}
          set(p);$('journey').scrollIntoView({block:'nearest'})
        })
        status('Tippe auf eine Position in Winnipeg.')
      }})
  }
  function read(){
    const date=mode==='now'?today():$('jDate').value,at=mode==='now'?nowSec():seconds($('jClock').value)
    if(date<$('jDate').min||date>$('jDate').max)throw Error('Datum außerhalb des Fahrplans.')
    if(points.length<2||points.some(x=>!x))throw Error('Bitte Start und Ziel wählen.')
    if(new Set(points.map(p=>p.id||p.lat+','+p.lon)).size!==points.length)throw Error('Unterschiedliche Halte und Punkte wählen.')
    if(!num('jWalk')&&points.some(p=>!p.id))throw Error('Für Orte und Kartenpunkte muss die Gehgrenze über 0 m liegen.')
    return {date,at,from:points[0],to:points.at(-1),via:points.slice(1,-1),reorder:points.length>=4&&$('reorder').checked,
      arrive:mode==='arrive',speed:num('jSpeed'),goal:$('jGoal').value,limit:num('jWalk'),changes:num('changes'),buffer:num('jBuffer')*60,
      accessible:$('accessible').checked,estimate:$('estimates').checked,live:$('jLive').checked,network:version}
  }
  async function search(blocked=[],preferred=null){
    let o
    try{o={...read(),blocked}}catch(e){return status(e.message)}
    plans=[];stamp++;following=false;liveInfo.clear();geoPanel()
    $('jOptions').replaceChildren();$('jResult').replaceChildren()
    preview()
    const id=++generation
    const motion=$('jMotion')
    motion.innerHTML=routeMotion();motion.hidden=false
    const report=({step,label})=>{if(id===generation){stage(motion,step);status(label)}}
    $('findRoute').disabled=true;status('Verbindungen werden geprüft …')
    try{
      let result=[]
      if(!result.length)result=await job('journey',{date:o.date,options:o},report)
      if(id!==generation)return
      if(!result.length)throw Error('Keine passende Verbindung in sechs Stunden. Umstiege, Gehwege oder Uhrzeit ändern.')
      if(o.live&&navigator.onLine){
        report({step:5,label:'Aktuelle Abfahrten abgleichen …'})
        const rows=await snapshot([...result.map(p=>p.rides[0]),...result.flatMap(p=>p.rides.slice(1))],o)
        if(id!==generation)return
        if(rows.size){
          for(const p of result)liveInfo.set(p,outlook(p,o.date,rows,mode==='now'&&o.date===today()?o.at:null))
          const penalty=p=>{const a=liveInfo.get(p);return a.cancel?3:a.missed?2:a.risk?1:0}
          result.sort((a,b)=>penalty(a)-penalty(b)||(o.goal==='fast'&&!o.arrive?liveInfo.get(a).arrival-liveInfo.get(b).arrival:0))
        }
      }
      stage(motion,6)
      opts=o;plans=result;leg=0;following=false
      const signature=p=>p.rides.map(r=>[r.trip,r.dep,r.from.id,r.to.id].join('/')).join('|')
      const match=preferred?plans.findIndex(p=>signature(p)===signature(preferred)):0
      chosen=Math.max(0,match)
      if(match<0)note('Gespeicherte Fahrt nicht gefunden. Neue Vorschläge anzeigen.')
      status(result.length+' '+(result.length===1?'Verbindung':'Verbindungen')+' · '+(result[0].source==='OTP'?'Straßennetz + Fahrplan':result[0].source==='OSM'?'Fahrplan + Fußwegenetz':'Lokaler Fahrplan'))
      if(here()){drawOptions();drawRoute(true);if(innerWidth<900)$('jOptions').scrollIntoView({block:'start'})}
    }catch(e){if(id===generation)status(e.message)}
    finally{if(id===generation){
      $('findRoute').disabled=false
      setTimeout(()=>{if(id===generation)motion.hidden=true},matchMedia('(prefers-reduced-motion:reduce)').matches?0:300)
    }}
  }
  function drawOptions(){
    const min=key=>Math.min(...plans.map(p=>p[key]))
    $('jOptions').innerHTML=plans.map((p,i)=>{
      const reason=p.duration===min('duration')?'Kürzeste Fahrtdauer':p.transfers===min('transfers')?'Wenig Umstiege':p.meters===min('meters')?'Kurzer Fußweg':'Alternative'
      return '<button class="choice" aria-pressed="'+(chosen===i)+'" data-result="'+i+'"><span class="between"><b>'+windowText(p).range+'</b>'+windowText(p).length+'</span><span class="routeBadges">'+p.rides.map(r=>badge(r.line)).join(icon('chevron'))+'</span><small>'+reason+' · '+p.meters+' m zu Fuß'+(p.estimated?' (ca.)':'')+' · '+p.transfers+' × umsteigen</small><small data-forecast hidden></small></button>'
    }).join('')
    updateLabels()
    $('jOptions').querySelectorAll('button').forEach(b=>b.onclick=()=>{chosen=+b.dataset.result;leg=0;following=false;drawOptions();drawRoute(true);reveal()})
  }
  function updateLabels(){
    $('jOptions').querySelectorAll('[data-forecast]').forEach((label,i)=>{
      const x=liveInfo.get(plans[i])
      label.hidden=!x?.seen
      if(label.hidden){label.textContent='';return}
      label.className=x.risk||x.cancel||x.missed?'warn':'liveGreen'
      label.textContent=liveText(x)+(x.rows[0]&&!x.rows[0].cancel?' · Bus '+x.rows[0].t.slice(11,16):'')
    })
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
    $('jResult').innerHTML='<div class="between"><h2>'+windowText(p).range+'</h2><button id="saveTrip">'+icon('bookmark')+'Speichern</button></div><small>'+esc(opts.date)+' · '+windowText(p).length+' · '+(p.source==='OTP'?'OpenTripPlanner':'Winnipeg Transit · GTFS')+'</small>'+
      (p.estimated?'<p class="warn">Gehwege sind geschätzt. Querungen und Hindernisse prüfen.</p>':'')+
      '<div id="journeySteps">'+p.rides.map((r,i)=>walkText(r.walk,i)+'<article class="leg"><button data-leg="'+i+'"><time>'+clock(r.dep)+'</time>'+badge(r.line)+'<span><b>'+esc(r.from.name)+'</b><small>'+esc(r.head)+' · '+(r.stops.length-1)+' Halte</small><small>Bis '+esc(r.to.name)+' · '+clock(r.arr)+'</small>'+(i?'<small class="'+(r.slack<120?'warn':'')+'">'+Math.floor(r.slack/60)+' min '+r.slack%60+' s Reserve nach Puffer</small>':'')+'</span></button><button class="quiet" aria-label="Abfahrten '+esc(r.line)+'" data-jlive="'+i+'">'+icon('signal')+'</button></article>').join('')+walkText(p.exit,p.rides.length)+'</div>'+
      '<div class="actions"><button id="follow" class="primary">'+(following?(leg===p.rides.length-1?'Am Ziel':'Nächste Fahrt'):'Fahrt begleiten')+'</button><button id="missed">Bus verpasst</button></div><p class="tip" role="status" id="watch"></p>'
    focus(leg,whole)
    geoPanel()
    if(fix||points.some(p=>p.gps))position(fix||points.find(p=>p.gps))
    $('jResult').querySelectorAll('[data-walk]').forEach(b=>b.onclick=()=>{
      const idx=+b.dataset.walk
      const w=idx===p.rides.length?p.exit:p.rides[idx].walk
      leg=Math.min(idx,p.rides.length-1);drawRoute();zoomWalk(w)
    })
    $('jResult').querySelectorAll('[data-leg]').forEach(b=>b.onclick=()=>{leg=+b.dataset.leg;drawRoute();reveal()})
    $('jResult').querySelectorAll('[data-jlive]').forEach(b=>b.onclick=()=>openLive(p.rides[b.dataset.jlive].from))
    $('follow').onclick=()=>{
      if(!following)following=true
      else if(leg===p.rides.length-1){following=false;leg=0;stopLive();note('Fahrt beendet')}
      else leg++
      drawRoute();reveal()
    }
    $('missed').onclick=()=>{
      const r=p.rides[leg],day=dateShift(opts.date,Math.floor(r.dep/86400))
      const depart=Math.ceil(Math.max(r.dep+1,relativeNow(opts.date,today(),nowSec()))/60)*60
      reroute(r.from,depart,leg,[...opts.blocked,(r.serviceDate||day.replaceAll('-',''))+'/'+r.trip])
    }
    if(opts.from.gps||opts.to.gps)$('saveTrip').textContent='Ohne Standort speichern'
    $('saveTrip').onclick=async()=>{
      const {options,copy}=withoutGPS(opts,p)
      const id=crypto.randomUUID()
      const t={schema:5,kind:'journey',id,name:short(options.from.name)+' → '+short(options.to.name),done:[],log:[],cursor:0,
        options:{...options,excluded:[],required:[],start:copy.dep,duration:copy.duration},plan:{...copy,total:copy.rides.length}}
      await library.save(t)
      note(ctx.savedStatus())
    }
    watch()
  }
  function reroute(stop,depart,completed,blocked){
    const nextDate=dateShift(opts.date,Math.floor(depart/86400))
    if(nextDate<$('jDate').min||nextDate>$('jDate').max)return note('Keine Fahrplandaten für diesen Tag.')
    points=[stop,...remaining(plans[chosen],completed).filter(x=>x.id!==stop.id),opts.to]
    $('jDate').value=nextDate
    $('jClock').value=clock((depart+86400)%86400).slice(0,5)
    setMode('depart');drawPoints()
    reset();search(blocked)
  }
  const cache=new Map()
  async function fetchStop(id){
    const old=cache.get(id)
    if(old&&Date.now()-old.time<25000)return old.pending
    const pending=api('dep?stop='+encodeURIComponent(id)).then(predictions).catch(()=>null)
    cache.set(id,{pending,time:Date.now()})
    if(cache.size>30)cache.delete(cache.keys().next().value)
    return pending
  }
  async function snapshot(rides,o){
    const now=relativeNow(o.date,today(),nowSec())
    const ids=[...new Set(rides.filter(r=>Math.abs(now-r.dep)<5400).map(r=>r.from.id))].slice(0,6)
    return new Map(await Promise.all(ids.map(async id=>[id,await fetchStop(id)])))
  }
  function liveText(x){
    return x?.cancel?'Fahrt fällt aus':x?.missed?'Einstieg möglicherweise verpasst':x?.risk?'Anschluss gefährdet':x?.seen?'Live · '+x.seen+' Abfahrt'+(x.seen===1?'':'en')+' geprüft':''
  }
  async function watch(){
    const p=plans[chosen],box=$('watch')
    if(!p||!box||!here()||document.hidden)return
    const r=p.rides[leg],id=++stamp
    box.textContent='Fahrplan · '+clock(r.dep)+' ab #'+r.from.id
    if(!opts.live)return
    // Refresh all initially offered departures without stealing focus or
    // resetting a user's choice. Prioritise the active leg during guidance.
    const compare=!leg&&!following
    const rows=await snapshot(compare?[...plans.map(x=>x.rides[0]),...plans.flatMap(x=>x.rides.slice(1))]:p.rides.slice(leg),opts)
    if(id!==stamp||!here())return
    const now=relativeNow(opts.date,today(),nowSec())
    if(compare){
      for(const x of plans)liveInfo.set(x,outlook(x,opts.date,rows,mode==='now'?now:null))
      updateLabels()
    }
    if(!rows.size)return
    const state=compare?liveInfo.get(p):outlook(p,opts.date,rows,null,leg),row=state.rows[leg]
    if(!state.seen){box.textContent+=[...rows.values()].every(v=>!v)?' · Live nicht erreichbar.':' · Keine passende Echtzeitprognose.';return}
    box.textContent=(row&&!row.cancel?'Live · '+row.t.slice(11,16)+' ab #'+r.from.id+' · ':'')+liveText(state)+' · Stand '+clock(nowSec())
    if(state.risk||state.cancel||state.missed){
      const alt=document.createElement('button')
      alt.className='quiet'
      const canceled=state.rows.findIndex(x=>x?.cancel)
      const from=canceled===leg?r.from:r.to
      const at=canceled===leg?Math.max(now,r.dep):r.arr+(row?.shift||0)+opts.buffer
      if(state.missed&&canceled!==leg){
        alt.textContent='Ab jetzt vom Start neu planen'
        alt.onclick=()=>{setMode('now');search([...opts.blocked,r.serviceDate+'/'+r.trip])}
      }else{
        alt.textContent='Alternative ab '+short(from.name)+' suchen'
        alt.onclick=()=>reroute(from,Math.ceil(at/60)*60,canceled===leg?leg:leg+1,canceled<0?opts.blocked:[...opts.blocked,p.rides[canceled].serviceDate+'/'+p.rides[canceled].trip])
      }
      box.append(alt)
    }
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
    geoPanel()
  }
  function restore(t){
    const o=t.options
    points=[o.from,...o.via,o.to]
    setMode(o.arrive?'arrive':'depart')
    for(const [id,v] of Object.entries({jClock:clock(o.at),jDate:o.date,jBuffer:o.buffer/60,jWalk:o.limit,jSpeed:o.speed,jGoal:o.goal,changes:o.changes}))$(id).value=v
    for(const [id,v] of Object.entries({jLive:o.live,estimates:o.estimate,accessible:o.accessible,reorder:o.reorder}))$(id).checked=!!v
    drawPoints();reset();search(o.blocked||[],t.plan)
  }
  function command(a,from,to){
    stopLive()
    points=[from,to]
    $('jDate').value=a.date
    if(a.time)$('jClock').value=a.time
    setMode(a.arrive?'arrive':a.time?'depart':'now')
    $('jGoal').value=a.goal
    $('jBuffer').value=a.buffer
    if(a.speed){$('jSpeed').value=a.speed;$('jWalk').value=a.limit}
    drawPoints();reset()
    if($('finder').reportValidity())return search([],a.preferred)
  }
  return {command,show,init,restore,setPoint,unfollow(){follow=false;geoPanel()},chooseTarget(){pick(points.length-1)},leave(){stamp++;pickPoint(null);stopLive();$('geoPanel').hidden=true},start(p){if(!points.length)init();points[0]=p;drawPoints();reset()}}
}
