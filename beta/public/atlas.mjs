import {$,esc,icon} from './icons.mjs'
const palette=['#1463f5','#dc348b','#009c91','#8350e8','#ed7526','#5b9f12','#dd4950','#267ca3','#a02cce','#c59307','#3b49cd','#00a772']
const lightPalette=['#659dff','#ff74cb','#36ead3','#bd93ff','#ffa668','#aced67','#ff8492','#67c5fe','#ee89ff','#ffdb61','#8c99ff','#77ffc6']
const rank=k=>k==='BLUE'?0:k.startsWith('D')?1:k.startsWith('F')?2:3
const sort=(a,b)=>rank(a)-rank(b)||a.localeCompare(b,'en',{numeric:true})
export function atlas(map,select,report){
  const lines=L.layerGroup(),nodes=L.layerGroup()
  let layer
  let model,active=false,shown,focus='',catalog=[],allStops=[],raf=0,theme='light',view
  const lookup=new Map()
  try{theme=localStorage.ljNetTheme==='dark'?'dark':'light'}catch{}
  function color(k){return (theme==='light'?palette:lightPalette)[catalog.indexOf(k)%palette.length]}
  function visible(){
    if(!active||!model)return
    nodes.clearLayers()
    const z=map.getZoom(),area=map.getBounds().pad(.12)
    const occupied=new Set(),cell=z>=16?8:z>=14?29:z>=12?45:67
    for(const s of allStops){
      if(!area.contains([s.lat,s.lon]))continue
      const ids=model.served[s.id]?.filter(k=>shown.has(k)&&(!focus||focus===k))
      if(!ids?.length||(!focus&&z<14&&ids.length<(z<12?4:2)))continue
      const xy=map.latLngToLayerPoint([s.lat,s.lon]),key=Math.round(xy.x/cell)+'/'+Math.round(xy.y/cell)
      if(occupied.has(key))continue
      occupied.add(key)
      const dot=L.circleMarker([s.lat,s.lon],{renderer:layer,radius:z>=15?5:ids.length>=3?4.8:3.4,weight:2,color:color(ids[0]),fillColor:theme==='light'?'white':'#11192c',fillOpacity:1,bubblingMouseEvents:false})
      dot.on('click',()=>select(s,model.served[s.id])).addTo(nodes)
    }
  }
  function schedule(){if(!active)return;cancelAnimationFrame(raf);raf=requestAnimationFrame(visible)}
  map.on('moveend resize',schedule)
  function redraw(){
    if(!active||!model)return
    lines.clearLayers();nodes.clearLayers()
    const picked=focus?[...shown].filter(k=>k!==focus).concat(focus):[...shown]
    for(const k of picked){
      const current=k===focus
      if(!lookup.has(k)){
        const line=L.polyline(model.lines[k].paths,{renderer:layer,smoothFactor:1.8,bubblingMouseEvents:false,lineCap:'round',lineJoin:'round'})
        line.on('click',e=>{highlight(k,false);select({name:'Linie '+k+' · '+model.lines[k].long,lat:e.latlng.lat,lon:e.latlng.lng},[k])})
        lookup.set(k,line)
      }
      lookup.get(k).setStyle({color:color(k),weight:current?5.5:focus?2:3.3,opacity:current?1:focus?.16:.92}).addTo(lines)
    }
    $('netCount').textContent=shown.size+' / '+catalog.length
    $('mapInfo').textContent=focus?'Linie '+focus+' · '+model.lines[focus].long:shown.size+' Linien · Winnipeg'
    $('netList').querySelectorAll('[data-focus]').forEach(b=>{
      const k=b.dataset.focus
      b.setAttribute('aria-pressed',focus===k)
      const eye=b.nextElementSibling
      eye.setAttribute('aria-pressed',shown.has(k))
      eye.setAttribute('aria-label','Linie '+k+(shown.has(k)?' ausblenden':' einblenden'))
    })
    schedule()
  }
  function highlight(k,zoom=true){
    focus=focus===k?'':k
    if(focus)shown.add(k)
    redraw()
    if(zoom&&focus)map.fitBounds(lookup.get(k).getBounds(),{padding:[54,72],maxZoom:15,animate:false})
  }
  function list(){
    const q=$('netSearch').value.trim().toLowerCase()
    $('netList').innerHTML=catalog.filter(k=>(k+' '+model.lines[k].long).toLowerCase().includes(q)).map(k=>
      '<div style="--ink:'+color(k)+'"><button data-focus="'+esc(k)+'" aria-pressed="'+(focus===k)+'"><i></i><b>'+esc(k)+'</b><span>'+esc(model.lines[k].long)+'</span></button><button data-eye="'+esc(k)+'" aria-pressed="'+shown.has(k)+'" aria-label="Linie '+esc(k)+(shown.has(k)?' ausblenden':' einblenden')+'">'+icon('eye')+'</button></div>').join('')||'<small>Keine passende Linie</small>'
  }
  function skin(){
    document.body.classList.toggle('daynet',active&&theme==='light')
    $('map').classList.toggle('light',active&&theme==='light')
    $('netTheme').innerHTML=icon(theme==='light'?'moon':'sun')+(theme==='light'?'Dunkel':'Hell')
  }
  function home(){map.setView([49.881,-97.164],innerWidth<700?10.5:11.25,{animate:false})}
  async function enter(stops){
    // A detached Leaflet canvas can retain a cancelled redraw request.
    // Use one renderer per visit, including its own polyline cache.
    if(!layer)layer=L.canvas({padding:.22,tolerance:5})
    active=true;skin()
    map.invalidateSize({pan:false})
    if(view)map.setView(...view,{animate:false});else home()
    lines.addTo(map);nodes.addTo(map)
    $('mapInfo').textContent='Linien werden geladen …'
    try{
      if(!model){
        const data=await fetch('/atlas.json').then(r=>{if(!r.ok)throw Error();return r.json()})
        if(!active)return
        model=data;catalog=Object.keys(model.lines).sort(sort)
        shown=new Set(catalog.filter(k=>rank(k)<3))
        try{const saved=JSON.parse(localStorage.ljLayers);if(Array.isArray(saved))shown=new Set(saved.filter(k=>catalog.includes(k)))}catch{}
      }
      allStops=[...stops].sort((a,b)=>(model.served[b.id]?.length||0)-(model.served[a.id]?.length||0))
      list();redraw()
    }catch{if(active){$('mapInfo').textContent='Liniennetz nicht geladen';report('Netzkarte erneut öffnen. Die Ortswahl bleibt verfügbar.')}}
  }
  function leave(){
    if(!active)return
    view=[map.getCenter(),map.getZoom()]
    active=false;cancelAnimationFrame(raf)
    nodes.clearLayers();lines.clearLayers();lookup.clear()
    nodes.remove();lines.remove();layer.remove();layer=null
    document.body.classList.remove('daynet')
  }
  function save(){try{localStorage.ljLayers=JSON.stringify([...shown])}catch{}}
  $('netList').onclick=e=>{
    const b=e.target.closest('button')
    if(!b)return
    const k=b.dataset.eye
    if(k){if(shown.has(k))shown.delete(k);else shown.add(k);if(k===focus)focus='';redraw()}
    else highlight(b.dataset.focus)
    save()
  }
  $('netSearch').oninput=()=>{if(model)list()}
  $('netTheme').onclick=()=>{
    theme=theme==='light'?'dark':'light'
    try{localStorage.ljNetTheme=theme}catch{}
    skin();if(model){list();redraw()}
  }
  $('netSets').onclick=e=>{
    const b=e.target.closest('[data-set]')
    if(!b||!model)return
    shown=new Set(catalog.filter(k=>b.dataset.set==='all'||b.dataset.set==='main'&&rank(k)<3))
    focus='';save();redraw()
  }
  return {enter,leave,home,get active(){return active}}
}
