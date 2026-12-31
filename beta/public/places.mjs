import {$,esc,icon,short} from './icons.mjs'
import {api} from './storage.mjs'
import {distance} from './v3/gtfs.mjs'
import {locate} from './location.mjs'

const kinds={address:'Adresse',mall:'Einkaufszentrum',department_store:'Kaufhaus',supermarket:'Supermarkt',convenience:'Laden',cafe:'Café',restaurant:'Restaurant',fast_food:'Imbiss',school:'Schule',university:'Universität',sports_centre:'Sportzentrum',fitness_centre:'Fitnessstudio',park:'Park',stadium:'Stadion',cinema:'Kino',hospital:'Krankenhaus',pharmacy:'Apotheke',neighbourhood:'Stadtteil',suburb:'Stadtteil',museum:'Museum',library:'Bibliothek',hotel:'Hotel',bus_station:'Busbahnhof',marketplace:'Markt',bakery:'Bäckerei'}
const norm=s=>s.normalize('NFKD').toLowerCase().replace(/\p{M}|['’]/gu,'').replace(/[^a-z0-9]+/g,' ').trim()
export const unpack=([name,address,district,kind,y,x,aliases])=>({name,address,district,kind,lat:y/1e6,lon:x/1e6,aliases})
const describe=p=>p.id?'Haltestelle · #'+p.id:[kinds[p.kind]||'Ort',p.address,!p.address&&p.district].filter(Boolean).join(' · ')
const key=p=>p.id||[p.lat,p.lon,p.name].join('/')
const same=(p,q)=>key(p)===key(q)
const simple=p=>p.id||p.kind
const entry=p=>{
  const name=norm(p.name)
  return {p,name,terms:norm([p.name,p.aliases,p.address,p.district,kinds[p.kind],p.kind,p.id].filter(Boolean).join(' '))}
}
// Preserve section priority without hiding distinct branches of the same chain.
export function distinctSections(sections){
  const seen=new Set()
  return sections.map(([name,list])=>[name,list.filter(p=>{
    const id=key(p)
    if(seen.has(id))return false
    seen.add(id)
    return true
  })]).filter(([,list])=>list.length)
}
function oneOff(a,b){
  if(Math.abs(a.length-b.length)>1)return false
  if(a.length>b.length)return oneOff(b,a)
  let i=0
  while(i<a.length&&a[i]===b[i])i++
  if(i===a.length)return true
  if(a.length!==b.length)return a.slice(i)===b.slice(i+1)
  return a.slice(i+1)===b.slice(i+1)||a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2)
}
export function indexPlaces(items){
  const index=items.map(entry)
  return (input,origin,limit=12)=>{
    const q=norm(input)
    if(!q)return []
    const words=q.split(' '),digits=/^\d+$/.test(q),matches=[]
    for(const {p,name,terms} of index){
      let penalty=0
      if(!words.every(w=>terms.includes(w))){
        if(digits||!words.every(w=>terms.includes(w)||w.length>=4&&name.split(' ').some(s=>oneOff(w,s))))continue
        penalty=15
      }
      const score=penalty+(p.id===q?-20:digits&&p.id?.startsWith(q)?-10:name===q?0:name.startsWith(q)?1:name.includes(q)?2:words.some(w=>name.startsWith(w))?3:6)
        +(p.kind==='neighbourhood'||p.kind==='suburb'?4:0)+(p.kind==='mall'?-.25:0)
      matches.push({p,score,d:origin?distance(origin,p):0})
    }
    return matches.sort((a,b)=>a.score-b.score||a.d-b.d||a.p.name.length-b.p.name.length).slice(0,limit).map(r=>r.p)
  }
}
let collection,cache,stopIndex
const load=()=>collection??=fetch('/places.json').then(r=>{if(!r.ok)throw Error();return r.json()}).then(rows=>indexPlaces(rows.map(unpack))).catch(()=>{collection=null;return null})
const saved=k=>{try{return JSON.parse(localStorage.getItem('lj42-'+k)||'[]').filter(p=>p&&typeof p.name==='string'&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&!p.gps)}catch{return []}}
function store(k,items){try{localStorage.setItem('lj42-'+k,JSON.stringify(items));return true}catch{return false}}
export function favorite(p){
  if(p.gps)return 'Standorte werden nicht gespeichert.'
  if(!p.id&&!p.kind)p={...p,kind:'pin'}
  const fav=saved('favorites'),exists=fav.some(x=>same(x,p))
  if(exists)return 'Bereits in deinen Favoriten.'
  return store('favorites',[p,...fav])?'In Favoriten gespeichert.':'Speichern im Browser nicht möglich.'
}
export function placePicker({modal,close,note,stops,title,via=false,origin,select,onMap,gps=true,optional=false,boarding=false}){
  let places,loading=!via,serial=0,closed=false
  if(boarding)stops=stops.filter(s=>s.board)
  if(cache!==stops){cache=stops;stopIndex=indexPlaces(stops)}
  const cancel=()=>{closed=true;serial++}
  modal(title,'<div class="placeSearch">'+icon('search')+'<input type="search" maxlength="90" id="placeQuery" autocomplete="off" autocorrect="off" placeholder="'+(via?'Haltestelle oder Nummer':'Geschäft, Adresse oder Haltestelle')+'" aria-label="Ort suchen" enterkeyhint="search"></div>'+
    (via?'<small>Zwischenhalte sind Haltestellen entlang der Busfahrt.</small>':'<div class="placeActions">'+(gps?'<button id="useHere">'+icon('locate')+'Mein Standort</button>':'')+(onMap?'<button id="pinPoint">'+icon('pin')+'Karte</button>':'')+'</div><button hidden id="address">Hausnummer und Straße bei der Stadt suchen</button>')+
    (optional?'<button class="quiet" id="clearPick">Keine Vorgabe</button>':'')+
    '<small id="searchMessage" role="status"></small><div id="placeHits"></div><small class="credit">Winnipeg Transit'+(via?'':' · © OpenStreetMap-Mitwirkende')+'</small>',cancel)
  const input=$('placeQuery'),results=$('placeHits'),message=$('searchMessage')
  const active=()=>!closed&&input===$('placeQuery')&&$('dialog').open
  function choose(p){
    if(!active())return
    cancel()
    if(!p.gps&&simple(p))store('recent',[p,...saved('recent').filter(x=>!same(x,p))].slice(0,6))
    close();select(p)
  }
  function render(sections){
    const favs=saved('favorites'),items=[]
    results.innerHTML=distinctSections(sections).map(([name,list])=>'<div class="groupTitle">'+name+(name==='Zuletzt gewählt'?'<button class="quiet" id="clearRecent">Leeren</button>':'')+'</div>'+list.map(p=>{
      const k=items.push(p)-1,star=favs.some(x=>same(x,p))
      const type=p.id?'bus':p.kind&&['supermarket','department_store','mall','convenience','clothes','bakery'].includes(p.kind)?'shop':'pin'
      return '<div class="placeRow"><button class="placeChoice" data-hit="'+k+'"><i>'+icon(type)+'</i><span><b>'+esc(p.name)+'</b><small>'+esc(describe(p))+'</small></span></button><button class="fav" data-star="'+k+'" aria-label="'+esc(p.name)+(star?' aus Favoriten entfernen':' zu Favoriten hinzufügen')+'" aria-pressed="'+star+'">'+icon('star')+'</button></div>'
    }).join('')).join('')
    results.scrollTop=0
    results.querySelectorAll('[data-hit]').forEach(b=>b.onclick=()=>choose(items[b.dataset.hit]))
    results.querySelectorAll('[data-star]').forEach(b=>b.onclick=()=>{
      const p=items[b.dataset.star],star=b.getAttribute('aria-pressed')==='true'
      const top=results.scrollTop
      const next=star?favs.filter(x=>!same(x,p)):[p,...favs]
      if(!store('favorites',next))return message.textContent='Speichern in diesem Browser gesperrt.'
      if(input.value.trim())render(sections)
      else draw()
      results.scrollTop=top
      message.textContent=star?'Aus Favoriten entfernt.':'Auf diesem Gerät favorisiert.'
    })
    if($('clearRecent'))$('clearRecent').onclick=()=>{store('recent',[]);draw()}
  }
  const allowed=x=>(!via||x.id)&&(!boarding||!x.id||stops.some(s=>s.id===x.id))
  function draw(){
    if(!active())return
    const q=input.value.trim()
    if(!via)$('address').hidden=!/^\d+[a-z]?\s+\S+/i.test(q)
    message.textContent=loading?'Orte werden geladen …':!via&&!places?'Ortsverzeichnis nicht geladen. Haltestellen bleiben verfügbar.':''
    if(!q){
      const fav=saved('favorites').filter(allowed)
      const rec=saved('recent').filter(allowed)
      const tips=via?[]:['Polo Park','The Forks Market','Canada Life Centre'].map(name=>places?.(name,origin,1)[0]).filter(Boolean)
      const typical=['20245','10907','10562','10823'].map(id=>stops.find(p=>p.id===id)).filter(Boolean)
      return render([['Favoriten',fav],['Zuletzt gewählt',rec],['In Winnipeg',tips],['Haltestellen',typical]])
    }
    if(!via&&!$('address').hidden&&!loading)message.textContent='Nur die Adresssuche bei der Stadt sendet die Eingabe an Open Data Winnipeg.'
    const matches=places?.(q,origin,22)||[],halts=stopIndex(q,origin,30)
    const placesFirst=!/^#?\d+$/.test(q)
    const groups=[['Orte',matches],['Haltestellen',halts]]
    render(placesFirst?groups:groups.reverse())
    if(!matches.length&&!halts.length&&!loading&&(via||$('address').hidden))message.textContent=via?'Keine passende Haltestelle.':'Kein Treffer. Hausnummer und Straße eingeben oder einen anderen Ort wählen.'
  }
  input.oninput=()=>{serial++;delete message.dataset.busy;draw()}
  input.onkeydown=e=>{
    if(e.key==='Enter'||e.key==='ArrowDown'){
      e.preventDefault()
      const address=$('address')
      if(e.key==='Enter'&&address&&!address.hidden)address.click()
      else results.querySelector('.placeChoice')?.focus()
    }
  }
  results.onkeydown=e=>{
    if(!['ArrowDown','ArrowUp'].includes(e.key))return
    e.preventDefault()
    const choices=[...results.querySelectorAll('.placeChoice')],i=choices.indexOf(e.target)+(e.key==='ArrowDown'?1:-1)
    if(i<0)input.focus();else choices[i]?.focus()
  }
  if(optional)$('clearPick').onclick=()=>{cancel();close();select(null)}
  input.focus();draw()
  if(via)return
  load().then(fn=>{places=fn;loading=false;if(!message.dataset.busy)draw()})
  if(onMap)$('pinPoint').onclick=()=>{cancel();close();onMap()}
  if(gps)$('useHere').onclick=async()=>{
    const token=++serial
    message.dataset.busy='1';message.textContent='Standort wird ermittelt …'
    try{
      const p=await locate()
      if(token!==serial||!active())return
      choose(p)
    }catch(e){if(token===serial&&active())message.textContent=e.message}
  }
  $('address').onclick=async()=>{
    const token=++serial,q=input.value.trim()
    message.dataset.busy='1';message.textContent='Suche bei Open Data Winnipeg …'
    try{
      const {items}=await api('address','POST',q)
      if(token!==serial||!active())return
      message.textContent=items.length?'':'Keine passende Adresse gefunden. Wähle einen anderen Ort.'
      if(items.length)render([['Adressen',items.map(x=>({...x,kind:'address'}))]])
    }catch{if(token===serial&&active())message.textContent='Adressdienst nicht erreichbar. Wähle einen anderen Ort.'}
  }
}
