import {atlas} from './atlas.mjs'
import {$,esc,icon,clock,short} from './icons.mjs'
const colors=['#ff52dc','#34fadd','#7da9ff','#ffb643','#bf8cff','#ff705a']
const styles=['Neon Glow','Bold Solid','Dashed','Dotted','Hollow Double','Marching Ants','Highlighter','Railway']
const prefs={color:colors[0],style:0,labels:true,walks:true,light:false,reduce:false,bus:true}
try{
  const x=JSON.parse(localStorage.ljVisual)
  if(colors.includes(x.color)&&styles[x.style])Object.assign(prefs,x)
}catch{}
const reduced=()=>matchMedia('(prefers-reduced-motion:reduce)').matches||prefs.reduce
const map=L.map('map',{zoomControl:false,scrollWheelZoom:true,zoomSnap:.25,zoomDelta:.75,zoomAnimation:true,inertia:true,wheelDebounceTime:45,attributionControl:false,minZoom:9,maxZoom:18}).setView([49.89,-97.15],12)
const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,updateWhenIdle:true,updateWhenZooming:false,keepBuffer:2})
tiles.addTo(map)
const attr=L.control.attribution({prefix:false,position:'bottomright'}).addTo(map)
attr.addAttribution('© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · Winnipeg Transit')
const group=L.layerGroup().addTo(map)
let onPoint=null,exit=null,markers=[],data=[],at=0,all=false,preview=false,select=()=>{},live=()=>{},anim=0,bounds,vehicle,network
const pt=s=>[s.lat,s.lon]
let actions,net,pin,delayed,follow=false
export function setupMap(callbacks){
  actions=callbacks;net=atlas(map,choose,callbacks.note)
  $('locateMap').onclick=callbacks.locate
  $('netPlace').onclick=callbacks.search
}
export function world(on,stops){
  clearPin();follow=false
  $('mapmenu').hidden=true;$('netTheme').hidden=!on
  if(!on){net.leave();return}
  bounds=null;data=[];markers=[];exit=null
  group.clearLayers();map.closePopup();cancelAnimationFrame(anim)
  $('details').replaceChildren()
  net.enter(stops)
}
export function clearPin(){
  clearTimeout(delayed)
  pin?.remove();pin=null
  $('mapChoice').hidden=true
  $('frame').classList.remove('pinOpen')
}
export function choose(p,ids=[]){
  if(p.lat<=49.68||p.lat>=50.08||p.lon<=-97.5||p.lon>=-96.88)return actions.note('Punkt im Raum Winnipeg wählen.')
  clearPin()
  if(onPoint){
    const set=onPoint;pickPoint(null);set(p);return
  }
  actions.pin(p)
  const card=$('mapChoice')
  pin=L.marker(pt(p),{interactive:false,icon:L.divIcon({className:'targetPin',iconSize:[32,32],iconAnchor:[16,32],html:'<i></i>'})}).addTo(map)
  card.innerHTML='<div class="between"><div><b>'+esc(short(p.name))+'</b><small>'+esc([p.id?'#'+p.id:p.address||'Winnipeg',p.id?ids.join(' · '):''].filter(Boolean).join(' · '))+'</small></div><button data-pin="close" aria-label="Punkt schließen">'+icon('close')+'</button></div>'+
    '<div class="pinButtons">'+[['from','Von hier','locate'],['to','Hierhin','pin'],['via','Zwischenziel','plus'],[p.id?'live':'near',p.id?'Abfahrten':'Halte','bus'],...(!p.gps?[['star','Merken','star']]:[])].map(([type,name,ic])=>'<button data-pin="'+type+'">'+icon(ic)+name+'</button>').join('')+'</div>'
  card.hidden=false;$('frame').classList.add('pinOpen')
  card.onclick=e=>{
    const key=e.target.closest('[data-pin]')?.dataset.pin
    if(!key)return
    if(key==='close')actions.pin(null)
    if(key!=='star')clearPin()
    if(key!=='close')actions.select(key,p)
  }
  const box=map.latLngToContainerPoint(pt(p)),size=map.getSize()
  if(box.y>size.y-card.offsetHeight-36||box.y<80||box.x<30||box.x>size.x-70)
    map.panTo(pt(p),{animate:!reduced(),duration:.25})
}
export function viewPoint(p){map.setView(pt(p),16,{animate:false});choose(p);reveal()}
export function followGPS(yes){follow=yes}
map.on('dragstart',()=>{if(follow){follow=false;actions?.unfollow()}})
map.on('movestart dblclick',()=>clearTimeout(delayed))
document.addEventListener('keydown',e=>{if(e.key==='Escape')clearPin()})
new ResizeObserver(()=>{map.invalidateSize({pan:false,debounceMoveend:true})}).observe($('map'))
function fit(){
  if(bounds?.isValid())map.fitBounds(bounds,{paddingTopLeft:[45,78],paddingBottomRight:[68,101],animate:false,maxZoom:16})
}
function settings(){
  $('mapmenu').innerHTML='<div class="between"><b>Kartenstil</b><button class="quiet" id="styleClose" aria-label="Schließen">'+icon('close')+'</button></div><div class="swatches">'+colors.map((c,i)=>'<button data-c="'+i+'" aria-label="'+['Pink','Mint','Blau','Orange','Violett','Rot'][i]+'" style="background:'+c+'" aria-pressed="'+(prefs.color===c)+'">'+(prefs.color===c?icon('check'):'')+'</button>').join('')+'</div><div class="stylelist">'+styles.map((s,i)=>'<button data-style="'+i+'" aria-pressed="'+(prefs.style===i)+'">'+s+'</button>').join('')+'</div>'+Object.entries({light:'Helle Karte',labels:'Haltestellen',walks:'Fußwege',bus:'Bussymbol',reduce:'Weniger Bewegung'}).map(([k,v])=>'<label class="check">'+v+'<input type="checkbox" data-pref="'+k+'" '+(prefs[k]?'checked':'')+'></label>').join('')
  $('styleClose').onclick=()=>{$('mapmenu').hidden=true;$('style').focus()}
}
$('mapmenu').onclick=e=>{
  const b=e.target.closest('button,input')
  if(!b||b.id==='styleClose')return
  if(b.dataset.c)prefs.color=colors[b.dataset.c]
  if(b.dataset.style)prefs.style=+b.dataset.style
  if(b.dataset.pref)prefs[b.dataset.pref]=b.checked
  try{localStorage.ljVisual=JSON.stringify(prefs)}catch{}
  if(!b.dataset.pref)settings()
  draw(false)
}
$('style').onclick=()=>{settings();$('mapmenu').hidden=!$('mapmenu').hidden}
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('mapmenu').hidden=true})
$('zoomIn').onclick=()=>map.zoomIn()
$('zoomOut').onclick=()=>map.zoomOut()
$('fit').onclick=()=>{clearPin();if(net?.active)net.home();else fit()}
$('prev').onclick=()=>select(at-1)
$('next').onclick=()=>select(at+1)
$('whole').onclick=()=>{all=true;draw()}
$('segment').onclick=()=>{all=false;draw()}
function popup(s){
  const b=document.createElement('div')
  b.innerHTML='<b>'+esc(s.name)+'</b><small>#'+esc(s.id)+'</small><button>Live-Abfahrten</button>'
  b.querySelector('button').onclick=()=>live(s)
  return b
}
function marker(s,i,major){
  const c=L.circleMarker(pt(s),{radius:major?7:3.6,color:major?'#fff':'#14192b',weight:major?2:1.4,fillColor:major?prefs.color:'#fff',fillOpacity:1}).addTo(group)
  c.options.bubblingMouseEvents=false;c.on('click',()=>choose(s))
  if(major&&prefs.labels){
    const left=map.latLngToContainerPoint(pt(s)).x>map.getSize().x*.54
    c.bindTooltip(esc(short(s.name)),{permanent:true,direction:left?'left':'right',offset:[left?-7:7,i===0?-16:16],className:'stoplabel',opacity:1})
  }
}
function drawWalk(w){
  if(!w||!prefs.walks)return
  const path=w.path||[pt(w.from),pt(w.to)]
  const color=prefs.light?'#13624b':'#64ffce'
  L.polyline(path,{weight:4,color,dashArray:'3 7',interactive:false}).addTo(group)
  if(w.kind==='street'&&w.path){
    for(const [p,v,gap] of [[w.from,path[0],w.firstGap],[w.to,path.at(-1),w.lastGap]]){
      if(gap>0)L.polyline([pt(p),v],{weight:3,color:'#ffba75',dashArray:'2 6',interactive:false}).addTo(group)
    }
  }
  for(const p of [w.from,w.via,w.to].filter(Boolean))if(!p.id){
    L.circleMarker(pt(p),{radius:7,color:'white',weight:2,fillColor:p.gps?'#277fff':color,fillOpacity:1,bubblingMouseEvents:false}).addTo(group).on('click',()=>choose(p))
      .bindTooltip(esc(p.name),{permanent:prefs.labels,direction:'top',className:'stoplabel',offset:[0,-10]})
  }
}
function line(r,i,overview){
  drawWalk(r.walk)
  const path=r.path||r.stops.map(pt),color=prefs.color
  const drawLine=(weight,opacity,extras={})=>L.polyline(path,{color,weight,opacity,lineCap:'round',lineJoin:'round',interactive:false,...extras}).addTo(group)
  if(!r.path){drawLine(3,.85,{dashArray:'3 7'});return path}
  const style=prefs.style
  if(!overview&&style===0){drawLine(16,.13);drawLine(10,.24)}
  const top=drawLine(overview?3:[4.5,7,5,5,8,5,14,6][style],overview?.78:style===6?.54:1,{dashArray:[null,null,'12 10','1 10',null,'10 10',null,null][style],className:style===5&&!reduced()?'ants':''})
  if(!overview&&style===4)drawLine(3,1,{color:'#101724'})
  if(!overview&&style===7)drawLine(3,1,{color:'#101724',dashArray:'4 8',lineCap:'butt'})
  if(!overview&&style===0)drawLine(1.5,.9,{color:'#fff'})
  if(!overview&&!reduced()&&[0,1,6].includes(style)){
    const node=top.getElement(),len=node.getTotalLength()
    node.animate([{strokeDasharray:len+'px',strokeDashoffset:len+'px'},{strokeDasharray:len+'px',strokeDashoffset:'0px'}],{duration:400,easing:'cubic-bezier(.23,1,.32,1)'})
  }
  if(overview)L.polyline(path,{weight:12,opacity:0,bubblingMouseEvents:false}).on('click',e=>choose(pointName(e.latlng))).addTo(group)
  return path
}
function animate(paths,repeat=false){
  cancelAnimationFrame(anim)
  if(vehicle)group.removeLayer(vehicle)
  vehicle=null
  if(!repeat&&(!prefs.bus||['journey','live'].includes(document.body.dataset.page)))return
  const segments=[]
  let total=0
  for(const path of paths)for(let i=1;i<path.length;i++){
    const a=L.latLng(path[i-1]),b=L.latLng(path[i]),length=a.distanceTo(b)
    if(length>0)segments.push({a,b,begin:total,end:total+=length})
  }
  if(!total)return
  vehicle=L.marker(segments[0].a,{interactive:false,icon:L.divIcon({className:'buspin',html:icon('bus'),iconSize:[31,31]})}).addTo(group)
  let start=performance.now(),cursor=0
  const tick=t=>{
    const fraction=reduced()?.46:Math.min(repeat?1:.62,(t-start)/(repeat?14000:3400))
    const pos=fraction*total
    while(cursor<segments.length-1&&segments[cursor].end<pos)cursor++
    while(cursor&&segments[cursor].begin>pos)cursor--
    const s=segments[cursor],u=(pos-s.begin)/(s.end-s.begin)
    vehicle.setLatLng([s.a.lat+(s.b.lat-s.a.lat)*u,s.a.lng+(s.b.lng-s.a.lng)*u])
    if(fraction<(repeat?1:.62)&&!reduced())anim=requestAnimationFrame(tick)
    else if(repeat)$('playback').textContent='Erneut abspielen'
  }
  tick(start)
}
function draw(reframe=true){
  if(!data.length){showPoints(markers);return}

  group.clearLayers();map.closePopup();cancelAnimationFrame(anim)
  document.body.classList.toggle('less',!!prefs.reduce)
  $('frame').style.setProperty('--route',prefs.color)
  $('map').classList.toggle('light',!!prefs.light)
  const r=data[at],rides=all?data:[r]
  bounds=L.latLngBounds(rides.flatMap(x=>[...(x.path||x.stops.map(pt)),...(x.walk&&prefs.walks?[pt(x.walk.from)]:[])]))
  if(exit&&prefs.walks&&(all||at===data.length-1)){
    bounds.extend(pt(exit.to))
    drawWalk(exit)
    if(exit.path&&exit.path.length)bounds.extend(L.latLngBounds(exit.path))
  }
  for(const x of rides)if(prefs.walks&&x.walk?.path?.length)bounds.extend(L.latLngBounds(x.walk.path))
  if(reframe)fit()

  const paths=rides.map((x,i)=>line(x,i,all))
  if(!all)r.stops.forEach((s,i)=>{if(prefs.labels||!i||i===r.stops.length-1)marker(s,i,!i||i===r.stops.length-1||s.id===r.focus)})
  else{marker(data[0].from,0,true);marker(data.at(-1).to,1,true)}
  $('segment').setAttribute('aria-pressed',!all)
  $('whole').setAttribute('aria-pressed',all)
  $('whole').disabled=data.length<2
  $('prev').disabled=at===0
  $('next').disabled=at===data.length-1
  $('mapInfo').innerHTML=all?'<b>Gesamte Tour</b><small>'+data.length+' Fahrten'+(data.some(x=>!x.path)?' · teils schematisch':'')+'</small>':'<strong class="line">'+esc(r.line)+'</strong><div><b>'+esc(r.head||short(r.to.name))+'</b><small>'+(preview?'Beispiel · ':'')+clock(r.dep)+' – '+clock(r.arr)+' · '+(r.stops.length-1)+' Halte'+(!r.path?' · schematisch':'')+'</small></div>'
  $('details').innerHTML=all?'<button id="playback">'+icon('play')+' Tour abspielen</button>':'<details><summary>'+icon('road')+'<span>'+esc(short(r.from.name))+' → '+esc(short(r.to.name))+'</span>'+icon('chevron')+'</summary><div class="stoplist">'+r.stops.map((s,i)=>'<button data-stop="'+i+'">'+esc(s.name)+'<small>#'+esc(s.id)+'</small></button>').join('')+'</div></details>'
  if(r.focus&&!all) $('details').insertAdjacentHTML('afterbegin','<small>Fahrplanvariante · keine Live-Position</small>')
  if(all)$('playback').onclick=()=>{if(reduced()){ $('playback').textContent='Weniger Bewegung ist aktiv';return }animate(paths,true);$('playback').textContent='Neu starten'}
  else{animate(paths);$('details').querySelectorAll('[data-stop]').forEach(b=>b.onclick=()=>{const s=r.stops[b.dataset.stop];map.setView(pt(s),Math.max(15,map.getZoom()),{animate:!reduced()});L.popup().setLatLng(pt(s)).setContent(popup(s)).openOn(map);reveal()})}
}
export function reveal(){if(innerWidth<900||$('frame').getBoundingClientRect().top<0)$('frame').scrollIntoView({behavior:reduced()?'instant':'smooth',block:'start'})}
export function showMap(rides,index,onSelect,onLive,example=false,end=null,overview=false){
  clearPin();exit=end;markers=[]
  $('frame').classList.remove('empty')
  data=rides;at=index;select=onSelect;live=onLive;all=overview&&rides.length>1;preview=example
  draw()
}

export function showPoints(points){
  cancelAnimationFrame(anim);group.clearLayers();map.closePopup()
  clearPin();markers=points;data=[];exit=null;vehicle=null
  $('frame').classList.add('empty')
  $('map').classList.toggle('light',!!prefs.light)
  $('mapInfo').textContent=onPoint?'Auf die Karte tippen':'Start und Ziel'
  $('details').replaceChildren()
  bounds=L.latLngBounds(points.map(pt))
  if(points.length)fit()
  for(const [i,s] of points.entries()){
    const dot=L.circleMarker(pt(s),{radius:7,weight:2,color:'white',fillOpacity:1,fillColor:i===0?'#30c798':'#ff52dc'}).addTo(group)
    dot.options.bubblingMouseEvents=false;dot.on('click',()=>choose(s))
    dot.bindTooltip(esc(short(s.name)),{permanent:true,direction:i?'left':'right',className:'stoplabel'})
  }
}
export function pickPoint(handler){
  onPoint=handler
  $('map').style.cursor=handler?'crosshair':''
  if(handler){$('mapInfo').textContent='Auf die Karte tippen';reveal()}
}
const pointName=p=>({lat:p.lat,lon:p.lng,name:'Kartenpunkt · '+p.lat.toFixed(4)+', '+p.lng.toFixed(4)})
map.on('click',({latlng:p})=>{
  if(!actions)return
  clearTimeout(delayed)
  delayed=setTimeout(()=>choose(pointName(p)),185)
})

let fixDot,accuracyCircle
export function position(p,center=false){
  if(!p){
    fixDot?.remove();accuracyCircle?.remove()
    fixDot=accuracyCircle=null
    return
  }
  if(!fixDot){
    accuracyCircle=L.circle(pt(p),{radius:p.accuracy,color:'#4a99ff',fillOpacity:.14,weight:1,interactive:false}).addTo(map)
    fixDot=L.circleMarker(pt(p),{color:'white',fillColor:'#2383ff',fillOpacity:1,weight:3,radius:8,interactive:false}).addTo(map)
  }
  accuracyCircle.setLatLng(pt(p)).setRadius(p.accuracy)
  fixDot.setLatLng(pt(p)).bringToFront()
  if(center)map.setView(pt(p),Math.max(15,map.getZoom()),{animate:false})
  else if(follow&&map.getCenter().distanceTo(pt(p))>12)map.panTo(pt(p),{animate:!reduced(),duration:.36})
}
export function zoomWalk(w){
  const b=L.latLngBounds([pt(w.from),pt(w.to),...(w.path||[])])
  map.fitBounds(b,{paddingTopLeft:[46,84],paddingBottomRight:[58,110],maxZoom:18,animate:false})
  reveal()
}
