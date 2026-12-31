import {$,esc,clock} from './icons.mjs'
import {lookup,names,objectives} from './assistant.mjs'
import {valid,privateInput} from './intent.mjs'
import {steps} from './dialogue.mjs'
import {cities,dateFor,dayFor,stations,berlinData,berlinTrips} from './cities.mjs'
import {voice} from './voice.mjs'
import {defaults,guest,validPrefs} from './preferences.mjs'
import {api} from './storage.mjs'

const demos=['Von Unicity nach Polo Park morgen um 8','Challenge ab Unicity um 6','Bus verpasst','Welche Linien fehlen mir?']
const berlinExamples=['Von Alexanderplatz nach Hauptbahnhof um 08:00','Von Zoologischer Garten nach Potsdamer Platz um 10:30']
const options=entries=>entries.map(([v,label])=>'<option value="'+esc(v)+'">'+esc(label)+'</option>').join('')
const prefsHTML=`<details id="prefs51"><summary>Persönliche Vorlieben</summary>
<div class="pair"><label>Tempo · km/h<input type="number" min="2" max="6" step=".5" id="pSpeed"></label>
<label>Gehweg · m<input type="number" min="50" max="1500" step="50" id="pLimit"></label>
<label>Puffer · min<input type="number" min="0" max="15" step="1" id="pBuffer"></label>
<label>A → B<select id="pGoal">${options(Object.entries(objectives).slice(1))}</select></label>
<label>Stimme<select id="pLang"><option value="de-DE">Deutsch</option><option value="en-CA">English</option></select></label>
<label>Netzkarte<select id="pTheme"><option value="auto">Wie bisher</option><option value="light">Hell</option><option value="dark">Dunkel</option></select></label></div>
<label class="check"><input type="checkbox" id="pHints"> Hinweise in der aktiven Challenge</label>
<small id="pScope"></small><div class="aChips"><button type="button" id="store51">Speichern</button><button type="button" id="export51">Exportieren</button><button type="button" id="forget51">Löschen</button></div><p role="status" id="prefStatus"></p></details>`
const key=k=>'p'+k[0].toUpperCase()+k.slice(1)
let profile='',prefs,rev=0,history=[],previous,city=cities[0],selected={},pending=[],session,contextVersion=0
export const hints=()=>prefs?.hints??true
function clear(){
  history=[];previous=undefined;selected={};pending=[];session=null
}
export async function scope(id){
  const version=++contextVersion
  profile=id;rev=0;prefs=null;city=cities[0];clear()
  try{
    const data=id?await api('preferences','GET',undefined,id):{data:await guest('GET')}
    if(version!==contextVersion)return
    rev=data.rev||0
    if(validPrefs(data.data))prefs=data.data
  }catch{}
}
async function cloud(text,signal,report){
  const post=async(path,body)=>{
    const res=await fetch(path,{method:'POST',headers:{'X-LJ':'5','X-LJ-Consent':'interpret'},body,credentials:'omit',cache:'no-store',signal})
    if(!res.ok)throw Error()
    return res
  }
  if(!session||Date.now()>=session.expires){
    const created=await (await post('/api/assist/session','')).json()
    signal.throwIfAborted()
    session=created
  }
  if(!/^[a-f0-9]{48}$/.test(session.id))throw Error()
  const stream=(await post('/agents/assist/'+session.id,text)).body.pipeThrough(new TextDecoderStream())
  const reader=stream.getReader()
  let tail=''
  for(;;){
    const {value,done}=await reader.read()
    if(done)break
    tail+=value
    const lines=tail.split('\n');tail=lines.pop()
    for(const line of lines){
      const event=JSON.parse(line)
      if(event.stage==='interpret')report('KI prüft deine Formulierung …')
      if(Array.isArray(event.commands)&&event.commands.length>0&&event.commands.length<=5&&event.commands.every(valid))return event.commands
    }
  }
  throw Error()
}
export function ultra(ctx){
  const legacy=$('ask').onclick
  $('ask').onclick=()=>{
    if(!ctx.ready())return
    const version=contextVersion
    let generation=0,controller,audio,partial=''
    function invalidate(){generation++;controller?.abort()}
    function dispose(){invalidate();audio?.dispose()}
    ctx.modal('Assist · 5.1',`<form id="assist" novalidate>
    <div class="top51"><select id="city51" aria-label="Stadt">${options(cities.map(c=>[c.id,c.name]))}</select>
    <button type="button" id="clear51">Neuer Chat</button></div>
    <small id="coverage51"></small>
    <div id="chat51" role="log" aria-label="Gespräch"></div>
    <div id="examples51" class="aChips"></div>
    <label for="task">Was hast du vor?</label>
    <textarea id="task" rows="2" maxlength="280" autocomplete="off" placeholder="Frag auf Deutsch oder Englisch …"></textarea>
    <div class="top51"><button type="button" id="speak">Diktieren</button><button type="button" hidden id="cancel51">Abbrechen</button>
    <button id="understand" class="primary">Senden</button></div>
    <div class="top51"><label class="check"><input type="checkbox" id="read51"> Vorlesen</label><button type="button" id="mute51">Ton aus</button></div>
    <p id="reply" role="status"></p><div id="proposal"></div>
    <label class="check" id="aiLabel"><input id="useAI" type="checkbox"> Einmalig KI nutzen, falls nötig</label>
    <small id="privacy51">Bei unklaren Anfragen sendet Assist mit deiner Freigabe den aktuellen Text an Cloudflare. Keine privaten Angaben. <a href="/info" target="_blank" rel="noopener">Datenschutz</a></small>
    ${prefsHTML}<button class="quiet" id="classic51" type="button">Klassische Eingabe · Winnipeg</button></form>`,dispose)
    const input=$('task'),panel=$('proposal'),send=$('understand'),form=$('assist')
    const report=text=>$('reply').textContent=text
    audio=voice(input,()=>$('pLang').value,report)
    function render(){
      const el=$('chat51')
      el.innerHTML=history.map(({mine,text})=>'<div class="'+(mine?'mine51':'answer51')+'">'+esc(text)+'</div>').join('')
      el.scrollTop=el.scrollHeight
    }
    function add(text,mine=false){
      history=[...history.slice(-11),{text,mine}];render()
      if(!mine)audio.say(text)
    }
    function reset(){invalidate();panel.replaceChildren();report('');send.disabled=false}
    function fill(){
      const p=prefs||defaults
      for(const [k,v] of Object.entries(p))$(key(k))[k==='hints'?'checked':'value']=v
      $('pScope').textContent=(profile?'Im Konto synchronisiert':'Lokal auf diesem Gerät')+' · '+(prefs?'Aktiv für neue Assist-Anfragen.':'Erst nach Speichern aktiv.')
    }
    fill()
    async function save(remove){
      const data={}
      for(const [k,v] of Object.entries(defaults)){
        const el=$(key(k))
        data[k]=typeof v==='number'?el.valueAsNumber:typeof v==='boolean'?el.checked:el.value
      }
      const out=$('prefStatus')
      if(!remove&&!validPrefs(data))return out.textContent='Werte prüfen. Tempo 2–6, Weg 50–1500, Puffer 0–15.'
      if(!confirm((remove?'Vorlieben löschen':'Diese Vorlieben speichern')+(profile?' · Konto?':' · dieses Gerät?')))return
      const method=remove?'DELETE':'PUT'
      reset()
      try{
        const result=profile?await api('preferences?rev='+rev,method,remove?undefined:JSON.stringify(data),profile):await guest(method,data)
        if(version!==contextVersion)return
        rev=result?.rev||0;prefs=remove?null:data
        fill();out.textContent=remove?'Gelöscht.':'Gespeichert.'
        ctx.onPrefs(prefs)
      }catch(e){out.textContent=e.status===409?'In einem anderen Fenster geändert. Bitte neu laden.':'Speichern fehlgeschlagen. Erneut versuchen.'}
    }
    $('store51').onclick=()=>save(false)
    $('forget51').onclick=()=>save(true)
    $('export51').onclick=()=>{
      const a=document.createElement('a')
      a.download='Linienjagd-Vorlieben.json'
      a.href=URL.createObjectURL(new Blob([JSON.stringify(prefs||{},null,2)],{type:'application/json'}))
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
    }
    function refresh(){
      const ber=city.id==='ber'
      $('city51').value=city.id
      $('coverage51').textContent=ber?'Pilot · U2, U5, S7, M4, Bus 100 · nur Fahrplan ab Haltestelle · VBB Verkehrsverbund Berlin-Brandenburg GmbH':'Fahrplan, Challenge und Live-Abfahrten · '+ctx.summary()
      $('aiLabel').hidden=$('privacy51').hidden=ber
      $('useAI').checked=false
      const examples=ber?berlinExamples:demos
      const chips=previous?['Morgen um 9',...(ber?[]:['Weniger laufen','Mit 5 Minuten Puffer']),...examples.slice(0,2)]:examples
      $('examples51').replaceChildren(...chips.map(s=>{
        const b=document.createElement('button');b.type='button';b.textContent=s
        b.onclick=()=>{partial='';reset();pending=[];input.value=s;input.focus()}
        return b
      }))
      render()
      if(!ber&&ctx.pin())$('examples51').prepend(Object.assign(document.createElement('button'),{textContent:'Zum Kartenpunkt',type:'button',onclick:()=>{reset();input.value='Bring mich zum Kartenpunkt';input.focus()}}))
    }
    function restart(){partial='';audio.stop();reset();clear();input.value='';refresh();input.focus()}
    $('city51').onchange=()=>{city=cities.find(c=>c.id===$('city51').value);restart()}
    $('clear51').onclick=restart
    $('classic51').onclick=()=>{dispose();clear();city=cities[0];legacy()}
    input.oninput=()=>{reset();pending=[]}
    $('useAI').onchange=reset
    function button(title,id,fn){
      const b=document.createElement('button');b.type='button';b.className='primary';b.id=id;b.textContent=title;b.onclick=fn;panel.append(b);return b
    }
    async function preview(command,source){
      const id=generation,current=()=>version===contextVersion&&id===generation&&form.isConnected&&$('dialog').open
      if(!valid(command)||command.action==='help'){report(source);pending=[];return add('Bitte nenne Start und Ziel oder wähle ein Beispiel. Für eine Änderung reicht etwa „Morgen um 9“.')}
      const a={...command},route=a.action==='route',challenge=a.action==='challenge',ber=city.id==='ber'
      const fields={},inputs={}
      if(ber&&(!route||a.goal&&a.goal!=='fast'||a.arrive||!a.from||/^(gps|hier|here)$/i.test(a.from)))return add('In Berlin kann ich Abfahrtsrouten zwischen zwei Haltestellen im Pilotnetz vergleichen. Nenne beide Haltestellen und die Abfahrtszeit.')
      if(route||challenge){
        a.date=dateFor(city,a.day)
        if(!a.time&&a.date!==dayFor(city))a.time='08:00'
        if(challenge&&!a.time)a.time=$('start').value
        a.goal??=challenge?'coverage':prefs?.goal||'balanced'
        a.buffer??=prefs?.buffer??3
        a.from??=challenge?ctx.start():'GPS'
      }
      report('Haltestellen und Orte prüfen …')
      if(a.action==='departures'&&!a.from&&ctx.pin()?.id)a.from=ctx.pin().id
      const data=ber?await berlinData():null
      if(!current())return
      for(const k of ['from','to']){
        if(!a[k])continue
        const isPin=/^(kartenpunkt|pin|this point|diesem punkt)$/i.test(a[k])
        const pin=isPin&&ctx.pin()
        if(isPin&&!pin)throw Error('Wähle zuerst einen Kartenpunkt.')
        const cached=selected[k]
        fields[k]=ber?stations(data,a[k]):pin&&route?[pin]:cached?.query===a[k]&&cached.route===route?[cached.point]:
          await lookup(a[k],ctx.stops().filter(s=>k!=='from'||!challenge||s.board),!route)
        if(!current())return
        if(!fields[k].length)throw Error('Kein Treffer für „'+a[k]+'“ in '+city.name+'. Bitte genauer angeben.')
      }
      if(!current())return
      if(route||challenge){previous=command;refresh()}
      const summary=[names[a.action]]
      if(route||challenge)summary.push((a.from+' → '+(a.to||'offenes Ende'))+' · '+city.name+' · '+a.date+' · '+(a.arrive?'Ankunft ':'ab ')+(a.time||'jetzt')+' · '+a.buffer+' Min. Puffer')
      if(!ber&&(route||challenge))summary.push(objectives[a.goal]+' · '+(prefs?prefs.speed+' km/h · bis '+prefs.limit+' m':'Gehoptionen aus dem Planer'))
      if(challenge)summary.push((a.hours||$('hours').value)+' Stunden · bestehende Filter · '+ctx.storage())
      if(route&&fields.from[0]?.gps)summary.push('Standort nach Bestätigung einmalig abfragen.')
      if(a.action==='save')summary.push(ctx.storage())
      if(a.action==='remaining'||a.action==='stats'||a.action==='missed')summary.push(ctx.summary())
      if(a.action==='remaining')summary.push(ctx.remaining())
      if(!ber&&(a.action==='departures'||route&&$('jLive').checked||challenge&&$('alerts').checked))summary.push('Live-Abfrage über Haltenummern bei Winnipeg Transit.')
      if(pending.length)summary.push('Danach einzeln prüfen · '+pending.map(p=>names[p.action]).join(' → '))
      report(source)
      add(summary.join(' · '))
      const title=document.createElement('strong')
      title.textContent=names[a.action]+(a.date?' · '+a.date+' · '+(a.time||'jetzt'):'')
      panel.append(title)
      for(const [k,options] of Object.entries(fields)){
        const label=document.createElement('label'),select=document.createElement('select')
        label.textContent=k==='to'?'Ziel':'Start'
        if(options.length>1)select.add(new Option('Treffer auswählen …',''))
        options.forEach((p,i)=>select.add(new Option([p.name,p.id?'#'+p.id:p.address||p.district].filter(Boolean).join(' · '),i)))
        inputs[k]=select;label.append(select);panel.append(label)
      }
      let comparing=false,compareButton,busy=false
      const details=document.createElement('div')
      const run=button(ber?'Verbindungen vergleichen':names[a.action],'runCommand',async()=>{
        if(!current()||busy||run.disabled)return
        busy=true;update()
        const compareOnly=comparing
        comparing=false
        const chosen={}
        try{
          for(const [k,s] of Object.entries(inputs)){
            const p=fields[k][s.value]
            if(!p.gps)selected[k]={query:a[k],point:p,route}
            chosen[k]=p.gps?await ctx.locate():p
            if(!current())return
          }
          if(ber){
            const t=a.time||new Date().toLocaleTimeString('en-GB',{timeZone:city.zone})
            const paths=berlinTrips(data,chosen.from.name,chosen.to.name,a.date,ctx.seconds(t),a.buffer)
            if(!paths.length)throw Error('Keine Verbindung im Pilotnetz innerhalb von sechs Stunden gefunden.')
            add(paths.map(path=>path.map(r=>r.line+' · '+clock(r.dep)+' '+r.from+' → '+clock(r.arr)+' '+r.to).join('\n')).join('\n\n'))
            reset();next();$('chat51').scrollIntoView({block:'nearest'});return
          }
          if(route||challenge)Object.assign(a,prefs?{speed:prefs.speed,limit:prefs.limit}:{})
          if(compareOnly){
            report('Fahrplan prüfen …')
            const plans=await ctx.compare(a,chosen.from,chosen.to,s=>{if(current())report(s)})
            if(!current())return
            if(!plans.length)throw Error('Keine Verbindung innerhalb von sechs Stunden. Ändere die Zeit oder den Gehweg.')
            report('Fahrplan · Ohne Live-Prognose')
            details.replaceChildren()
            for(const p of plans.slice(0,3)){
              const option=document.createElement('button')
              option.type='button';option.className='trip51'
              const summary=clock(p.dep)+' – '+clock(p.arr)+' · '+p.rides.map(r=>r.line).join(' → ')
              const diff=Math.round((p.arr-plans[0].arr)/60)
              option.textContent=summary+'\n'+p.meters+' m zu Fuß · '+p.transfers+' × umsteigen'+(diff?' · '+Math.abs(diff)+' Min. '+(diff>0?'später':'früher'):'')
              option.onclick=()=>{if(current()){a.preferred=p;dispose();ctx.close();ctx.execute(a,chosen).catch(e=>ctx.note(e.message))}}
              details.append(option)
            }
            add('Wähle eine Fahrt für die Karte. '+details.firstChild.textContent)
            details.scrollIntoView({block:'nearest'})
            return
          }
          if(a.action==='map'&&prefs?.theme&&prefs.theme!=='auto')a.action=prefs.theme
          if(['save','challenge'].includes(a.action)&&!confirm(names[a.action]+'? '+ctx.storage()))return
          dispose();ctx.close();await ctx.execute(a,chosen)
          if(pending.length)ctx.note('Weitere Schritte in Assist prüfen.')
        }catch(e){if(current())report(e.message);else ctx.note(e.message)}
        finally{busy=false;if(current())update()}
      })
      if(route&&!ber){
        compareButton=button('Im Chat vergleichen','compare51',()=>{comparing=true;run.click()})
        compareButton.className='quiet'
        panel.append(details)
      }
      function update(){
        run.disabled=busy||Object.values(inputs).some(i=>i.value==='')
        if(compareButton)compareButton.disabled=run.disabled
        for(const select of Object.values(inputs))select.disabled=busy
      }
      for(const [k,s] of Object.entries(inputs))s.onchange=()=>{
        details.replaceChildren();update()
        const point=fields[k][s.value]
        if(point&&!point.gps)selected[k]={query:a[k],point,route}
      }
      update()
      panel.scrollIntoView({block:'nearest'})
    }
    function next(){
      if(pending.length)button('Weiter · '+names[pending[0].action],'next51',()=>{reset();preview(pending.shift(),'Nächster Schritt').catch(e=>report(e.message))})
    }
    refresh();next()
    form.onsubmit=async e=>{
      e.preventDefault();audio.stop();reset();pending=[]
      const id=generation,text=input.value.trim(),online=$('useAI').checked
      $('useAI').checked=false
      if(privateInput(text))return report('Bitte kurz formulieren und sensible Angaben entfernen.')
      input.value='';add(text,true);send.disabled=true
      const place=text.match(/^(?:von|from) (.{2,70})$/i)
      if(place&&!/ (?:nach|zu|to) /i.test(text)){
        partial=text;send.disabled=false
        return add(/^from/i.test(text)?'Where would you like to go?':'Wohin möchtest du fahren?')
      }
      const complete=partial&&!/^(?:von |from |challenge |route )/i.test(text)
        ?partial+(/^from/i.test(partial)?' to ':' nach ')+text.replace(/^(?:nach|zu|to) /i,''):text
      partial=''
      const selectCity=complete.match(/^(?:in )?(winnipeg|berlin)(?:[,:] +|$)/i)
      if(selectCity){
        const target=cities.find(c=>c.name.toLowerCase()===selectCity[1].toLowerCase())
        if(target!==city){city=target;clear();refresh();add(text,true)}
        if(complete===selectCity[0]){send.disabled=false;return add($('coverage51').textContent)}
      }
      if(/^(?:toronto|in toronto)(?:[,: ]|$)/i.test(complete)){
        send.disabled=false;return add('Toronto ist noch nicht verfügbar. Wähle Winnipeg oder Berlin.')
      }
      let plan=steps(complete.slice(selectCity?.[0].length||0),previous),source='Auf diesem Gerät'
      try{
        if(online&&city.id==='wpg'&&complete===text&&plan[0].action==='help'){
          controller=new AbortController()
          const target=controller,timer=setTimeout(()=>target.abort(),12000)
          try{
            report('KI verbinden …')
            const proposals=await cloud(text,target.signal,s=>{if(generation===id)report(s)})
            if(proposals.some(a=>a.action==='help'))throw Error()
            plan=proposals;source='KI · bitte prüfen'
          }catch{source='KI nicht verfügbar · lokal'}
          finally{clearTimeout(timer)}
        }
        if(generation!==id||contextVersion!==version)return
        const [command,...rest]=plan
        pending=rest
        await preview(command,source)
      }catch(e){if(generation===id)report(e.message)}
      finally{if(generation===id)send.disabled=false}
    }
    input.focus()
  }
}
