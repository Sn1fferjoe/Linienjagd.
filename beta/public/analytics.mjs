import {$,clock,esc,icon,short} from './icons.mjs'
import {distance} from './v3/gtfs.mjs'
const fmt=new Intl.NumberFormat('de-DE',{maximumFractionDigits:1})
const minutes=s=>s<3600?Math.round(s/60)+' min':Math.floor(s/3600)+' h '+Math.floor(s%3600/60)+' min'
function length(ride){
  const points=ride.path?.map(([lat,lon])=>({lat,lon}))||ride.stops
  let m=0
  for(let i=1;i<points.length;i++)m+=distance(points[i-1],points[i])
  return m
}
export function measures(t){
  const {rides}=t.plan,seen=new Set(t.options.done||[])
  let bus=0,walk=0,meters=0,wait=0,pause=0,km=0,prev=t.options.start
  let longest=0,shortest=0,tight=0,least=Infinity,critical=0
  const points=rides.map((r,i)=>{
    const time=r.arr-r.dep
    bus+=time
    meters+=r.walk?.meters||0
    walk+=r.walk?.seconds||0
    pause+=r.pause||0
    wait+=Math.max(0,r.dep-prev-(r.walk?.seconds||0)-(r.pause||0))
    km+=length(r)/1000
    prev=r.arr
    if(i&&r.slack<120)tight++
    if(i&&r.slack<least){least=r.slack;critical=i}
    if(time>rides[longest].arr-rides[longest].dep)longest=i
    if(time<rides[shortest].arr-rides[shortest].dep)shortest=i
    const fresh=!seen.has(r.route)
    seen.add(r.route)
    return {i,time:r.arr,lines:seen.size,km,walk:meters,fresh}
  })
  const delayed=t.log.filter(r=>Number.isFinite(r.delayMin))
  return {points,bus,walk,wait,pause,meters,km,critical,least,tight,longest,shortest,
    meanWait:rides.length?wait/rides.length:0,
    onTime:delayed.filter(r=>r.delayMin>=0&&r.delayMin<=5).length,
    delay:delayed.length?delayed.reduce((sum,r)=>sum+r.delayMin,0)/delayed.length:null,
    samples:delayed.length,total:bus+walk+wait+pause}
}
const series={lines:'Linien',km:'Bus-km',walk:'Fußweg'}
const unit={lines:' Linien',km:' km',walk:' m'}
const colors={lines:'#6bf6cc',km:'#96b9ff',walk:'#ff91d9'}
let metric='lines',span=0
export function usage(tours){
  const counts=new Map()
  let trips=0
  for(const t of tours)for(const r of t.log||[]){
    if(!r.line)continue
    trips++
    counts.set(r.line,(counts.get(r.line)||0)+1)
  }
  return {trips,top:[...counts].sort((a,b)=>b[1]-a[1]||String(a[0]).localeCompare(String(b[0]))).slice(0,4)}
}
function ring(parts,total){
  let at=0
  const arcs=parts.map(([name,v,c],i)=>{
    const size=v*100/Math.max(1,total)
    const html='<circle data-part="'+i+'" cx="60" cy="60" r="50" fill="none" stroke="'+c+'" stroke-width="12" pathLength="100" stroke-dasharray="'+Math.max(.1,size-.8)+' 100" stroke-dashoffset="'+(-at)+'" transform="rotate(-90 60 60)"><title>'+name+' · '+minutes(v)+'</title></circle>'
    at+=size;return html
  }).join('')
  return '<div class="ringRow"><div id="timeRing"><svg viewBox="0 0 120 120">'+arcs+'</svg><div><b id="ringVal">'+Math.round(total/60)+'</b><small id="ringKey">Minuten</small></div></div><div class="breakdown">'+parts.map(([name,s,c],i)=>'<button data-part="'+i+'" aria-pressed="false"><i style="background:'+c+'"></i>'+name+'<b>'+minutes(s)+'</b></button>').join('')+'</div></div>'
}
export function dashboard(t,example,index,onFocus,archive=[]){
  if(!t)return
  clearTimeout(dashboard.pending)
  const m=measures(t),{points}=m,rides=t.plan.rides,end=points.at(-1)
  const root=$('analysis'),info=$('stats'),start=t.options.start
  const metricRow=(name,value,caption)=>'<div><small>'+name+'</small><b>'+value+'</b><small>'+caption+'</small></div>'
  const rideLink=(i,name,value)=>'<button class="statLink" data-link="'+i+'"><span>'+name+'<small>Linie '+esc(rides[i].line)+' · '+clock(rides[i].dep)+'</small></span><b>'+value+'</b>'+icon('chevron')+'</button>'
  const parts=[['Bus',m.bus,'#6bf6cc'],['Warten',m.wait,'#95b7ff'],['Gehen',m.walk,'#ff91d9'],['Pause',m.pause,'#ffc784']].filter(x=>x[1])
  const history=usage(archive),top=history.top
  const personal='<div class="past43"><div class="between"><h3>Mein Verlauf</h3><small>'+history.trips+' bestätigt</small></div>'+
    (top.length?top.map(([name,count])=>'<div class="rank43"><b>'+esc(name)+'</b><i style="--share:'+100*count/top[0][1]+'%"></i><b>'+count+'×</b></div>').join(''):'<small>Bestätige eine Fahrt, um deine häufigsten Linien zu sehen.</small>')+
    archive.filter(t=>t.log?.length).slice(0,3).map(t=>'<div class="between"><small>'+esc(t.options.date)+' · '+esc(t.name)+'</small><b>'+t.log.length+'×</b></div>').join('')+'</div>'
  info.innerHTML='<div><h2>'+esc(t.name)+'</h2><small>'+esc(t.options.date)+' · '+clock(start)+' – '+clock(end.time)+'</small></div>'+
    '<div class="statGrid">'+metricRow('Linien geplant',end.lines+' / '+t.plan.total,rides.length+' Fahrten')+metricRow('Reisezeit',minutes(m.total),(rides.length-1)+' Umstiege')+metricRow('Im Bus','≈ '+fmt.format(m.km)+' km','Streckenlänge')+metricRow('Zu Fuß',fmt.format(m.meters)+' m',t.plan.estimated?'Geschätzt':'Laut Plan')+'</div>'+
    '<h3>Zeitaufteilung</h3>'+ring(parts,m.total)+
    '<div class="between average43"><small>Ø Wartezeit pro Einstieg</small><b>'+minutes(m.meanWait)+'</b></div>'+
    personal+
    '<div><h3>Fahrten im Detail</h3>'+rideLink(m.longest,'Längste Fahrt',minutes(rides[m.longest].arr-rides[m.longest].dep))+rideLink(m.shortest,'Kürzeste Fahrt',minutes(rides[m.shortest].arr-rides[m.shortest].dep))+
    (rides.length>1?rideLink(m.critical,'Kleinste Reserve',Math.floor(m.least/60)+' min '+m.least%60+' s')+'<small>'+m.tight+' Umstiege mit weniger als 2 Min. zusätzlicher Reserve. Davon '+rides.slice(1).filter(r=>r.slack===0).length+' ohne Reserve.</small>':'')+'</div>'+
    (example?'<p class="tip">Beispieltour nach Fahrplan. Alle Werte sind geplant.</p>':'<div class="actual"><h3>Dein Fortschritt</h3><p>'+new Set(t.done).size+(new Set(t.done).size===1?' Linie':' Linien')+' abgehakt · '+t.log.length+' Fahrten bestätigt</p><p>'+(t.events||[]).filter(e=>e.kind==='miss').length+' verpasste Busse bei übernommenen Umplanungen</p><small>'+(m.samples?'Ø Live-Prognose bei Bestätigung '+fmt.format(m.delay)+' min · '+m.onTime+' von '+m.samples+' zwischen 0 und 5 Min. später':'Keine bestätigten Live-Prognosen')+'</small></div>')+
    (t.options.done?.length?'<small>Die Grafik zeigt die Resttour mit bereits gesammelten Linien. Zeit und Distanz gelten ab der Umplanung.</small>':'')
  let part=-1
  info.querySelectorAll('[data-part]').forEach(el=>el.onclick=()=>{
    part=part===+el.dataset.part?-1:+el.dataset.part
    $('ringVal').textContent=part<0?Math.round(m.total/60):Math.round(100*parts[part][1]/m.total)+' %'
    $('ringKey').textContent=part<0?'Minuten':parts[part][0]
    info.querySelectorAll('button[data-part]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.part===part))
    info.querySelectorAll('circle[data-part]').forEach(c=>c.style.opacity=part<0||+c.dataset.part===part?1:.25)
  })
  root.innerHTML='<div class="between"><h2>Tourverlauf</h2><select id="period" aria-label="Ausschnitt"><option value="0">Gesamt</option><option value="10800">3 Stunden</option><option value="3600">1 Stunde</option></select></div>'+
    '<div class="switch">'+Object.entries(series).map(([k,v])=>'<button data-metric="'+k+'">'+v+'</button>').join('')+'</div>'+
    '<div class="between" id="reading" aria-live="polite"></div><div id="plot"></div>'+
    '<small class="key43">Orange · Umstieg mit weniger als 2 min Reserve</small>'+
    '<div class="between"><button id="stepBack" aria-label="Vorige Fahrt">'+icon('left')+'</button><input type="range" id="scrub" min="0" max="'+(rides.length-1)+'" aria-label="Fahrt auf der Karte"><button id="stepNext" aria-label="Nächste Fahrt">'+icon('chevron')+'</button></div>'
  let at=index,lo,hi
  const plot=$('plot')
  function draw(recenter=true){
    const p=points[at],r=rides[at],range=Math.min(span||Infinity,Math.max(1,end.time-start))
    if(recenter||p.time<lo||p.time>hi){
      lo=Math.max(start,Math.min(end.time-range,p.time-range/2))
      hi=lo+range
    }
    const color=colors[metric],max=Math.max(1,Math.ceil(end[metric]))
    root.style.setProperty('--series',color)
    root.querySelectorAll('[data-metric]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.metric===metric))
    $('period').value=span
    $('scrub').value=at
    $('stepBack').disabled=at===0;$('stepNext').disabled=at===rides.length-1
    $('scrub').setAttribute('aria-valuetext',clock(r.arr)+' · Linie '+r.line)
    $('reading').innerHTML='<span><b>'+fmt.format(p[metric])+unit[metric]+'</b><small>Geplant bis '+clock(p.time)+'</small></span><span><b>'+esc(r.line)+'</b><small>'+esc(short(r.to.name))+'</small></span>'
    const x=t=>55+Math.round(515*(t-lo)/range),y=v=>174-Math.round(155*v/max)
    let dots=''
    let last=metric==='lines'?new Set(t.options.done||[]).size:0,path=''
    for(const q of points){
      if(q.time>hi)break
      if(q.time>=lo)path+=(path?'':'M55 '+y(last))+'H'+x(q.time)+'V'+y(q[metric])
      if(q.time>=lo&&rides[q.i].slack<120&&q.i>0)dots+='<circle cx="'+x(q.time)+'" cy="'+y(q[metric])+'" r="3" fill="#ffc784" stroke="#131923"/>'
      last=q[metric]
    }
    path=(path||'M55 '+y(last))+'H570'
    const marker=x(p.time),cy=y(p[metric])
    plot.innerHTML='<svg viewBox="0 0 610 211" role="img" aria-label="'+series[metric]+' im Tourverlauf"><defs><linearGradient id="wash" x2="0" y2="1"><stop stop-color="'+color+'" stop-opacity=".28"/><stop offset="1" stop-color="'+color+'" stop-opacity=".015"/></linearGradient></defs>'+
      [0,.25,.5,.75,1].map(f=>'<path d="M55 '+y(max*f)+'H570" stroke="#d6edff26" stroke-dasharray="3 5"/><text x="48" y="'+(y(max*f)+5)+'" text-anchor="end">'+fmt.format(Math.round(max*f))+'</text><text x="'+x(lo+f*range)+'" y="202" text-anchor="middle">'+clock(lo+f*range)+'</text>').join('')+
      '<path d="'+path+'V174H55Z" fill="url(#wash)"/><path d="'+path+'" fill="none" stroke="'+color+'" stroke-linejoin="round" stroke-width="2.6"/>'+dots+'<path d="M'+marker+' 12V174" stroke="#fff9"/><circle cx="'+marker+'" cy="'+cy+'" r="10" fill="'+color+'" opacity=".23"/><circle cx="'+marker+'" cy="'+cy+'" r="5.5" stroke="#fff" stroke-width="2" fill="'+color+'"/></svg>'
  }
  function select(i,center=true){
    if(at===i)return
    at=Math.max(0,Math.min(i,rides.length-1));draw(center)
    clearTimeout(dashboard.pending)
    dashboard.pending=setTimeout(()=>{if(!root.hidden&&$('scrub')?.value===String(at))onFocus(at)},70)
  }
  const seek=e=>{
    const box=plot.querySelector('svg').getBoundingClientRect(),t=lo+((e.clientX-box.left)*610/box.width-55)/515*(hi-lo)
    const hit=points.reduce((a,b)=>Math.abs(a.time-t)<=Math.abs(b.time-t)?a:b)
    select(hit.i,false)
  }
  plot.onpointerdown=e=>{plot.setPointerCapture(e.pointerId);seek(e)}
  plot.onpointermove=e=>{if(plot.hasPointerCapture(e.pointerId))seek(e)}
  $('scrub').oninput=e=>select(+e.target.value)
  $('stepBack').onclick=()=>select(at-1);$('stepNext').onclick=()=>select(at+1)
  $('period').onchange=e=>{span=+e.target.value;draw()}
  info.querySelectorAll('[data-link]').forEach(b=>b.onclick=()=>{select(+b.dataset.link);root.scrollIntoView({block:'nearest'})})
  root.querySelectorAll('[data-metric]').forEach(b=>b.onclick=()=>{metric=b.dataset.metric;draw()})
  draw()
}
