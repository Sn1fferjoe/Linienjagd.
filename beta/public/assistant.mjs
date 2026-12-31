import {$,esc} from './icons.mjs'
import {indexPlaces,unpack} from './places.mjs'
import {local,valid,privateInput} from './intent.mjs'
export const names={map:'Netzkarte',stats:'Statistik',archive:'Archiv',planner:'Tour planen',journey:'A nach B',tour:'Challenge öffnen',account:'Konto öffnen',missed:'Verpassten Bus ersetzen',save:'Aktuelle Fahrt speichern',remaining:'Offene Linien',departures:'Abfahrten anzeigen',route:'Verbindung suchen',challenge:'Tour berechnen und speichern',light:'Helle Netzkarte',dark:'Dunkle Netzkarte'}
export const objectives={coverage:'Viele Linien',safe:'Mehr Reserve',walk:'Wenig laufen',few:'Wenig Umstiege',fast:'Zeit',balanced:'Ausgewogen'}
const examples=['Von Unicity nach Polo Park morgen um 08:00','Challenge ab Unicity um 06:00','Bring mich zu Walmart','Abfahrten #20245','Welche Linien fehlen mir?','Bus verpasst','Statistik']
const gps=s=>/^(gps|hier|here|mein standort|my location|meinem standort)$/i.test(s)
let catalog
export async function lookup(text,stops,onlyStops){
  if(gps(text)&&!onlyStops)return [{gps:true,name:'Mein Standort · Freigabe erforderlich'}]
  const q=text.replace(/^#/,'').trim()
  if(/^\d{4,6}$/.test(q))return stops.filter(p=>p.id===q)
  const matches=indexPlaces(stops)(q,null,12)
  if(onlyStops)return matches
  catalog??=await fetch('/places.json').then(r=>r.json()).then(rows=>indexPlaces(rows.map(unpack)))
  const places=catalog(q,null,8)
  const top=matches.filter(p=>p.id==='20245'&&/^unicity( hub)?$/i.test(q))
  return [...top,...places,...matches.filter(p=>!top.includes(p))]
}
export function assistant(ctx){
  $('ask').onclick=()=>{
    if(!ctx.ready())return
    let revision=0,recorder,controller
    const stop=()=>{revision++;controller?.abort();recorder?.abort()}
    ctx.modal('Linienjagd Assist',`<form id="assist">
      <label for="task">Was möchtest du in Winnipeg tun?</label>
      <textarea id="task" rows="3" maxlength="280" required autocomplete="off" spellcheck="false" placeholder="Von Unicity nach Polo Park morgen um 08:00"></textarea>
      <div class="aChips">${examples.map((s,i)=>'<button type="button" data-ex="'+i+'">'+esc(s)+'</button>').join('')}</div>
      <label class="check"><input id="useAI" type="checkbox"> KI für diese Anfrage nutzen</label>
      <small>Optional sendest du nur den Text an Cloudflare Workers AI. Keine privaten Angaben oder Codes eingeben. Ohne KI funktionieren die Beispiele lokal. <a href="/info" target="_blank" rel="noopener">Datenschutz</a></small>
      <div class="actions"><button type="button" id="speak" hidden>Diktieren</button><button id="understand" class="primary">Vorschau</button></div>
      <p id="reply" role="status"></p><div id="proposal"></div>
    </form>`,stop)
    const form=$('assist'),input=$('task'),reply=$('reply'),panel=$('proposal'),send=$('understand')
    const reset=()=>{revision++;controller?.abort();panel.replaceChildren();reply.textContent='';send.disabled=false}
    input.oninput=reset;$('useAI').onchange=reset
    form.querySelectorAll('[data-ex]').forEach(b=>b.onclick=()=>{reset();input.value=examples[b.dataset.ex];input.focus()})
    const Speech=window.SpeechRecognition||window.webkitSpeechRecognition
    if(Speech){
      const mic=$('speak');mic.hidden=false
      mic.onclick=()=>{
        if(!confirm('Dein Browser kann die Aufnahme an seinen Spracherkennungsdienst senden. Jetzt auf Deutsch diktieren?'))return
        reset()
        try{
          recorder=new Speech();recorder.lang='de-DE';mic.disabled=true;mic.textContent='Höre zu …'
          recorder.onresult=e=>{reset();input.value=e.results[0][0].transcript.slice(0,280)}
          recorder.onerror=()=>reply.textContent='Diktat nicht verfügbar. Tippe deinen Wunsch ein.'
          recorder.onend=()=>{mic.disabled=false;mic.textContent='Diktieren'}
          recorder.start()
        }catch{mic.disabled=false;mic.textContent='Diktieren';reply.textContent='Bitte tippe deinen Wunsch ein.'}
      }
    }
    form.onsubmit=async e=>{
      e.preventDefault();reset()
      const id=revision,text=input.value.trim(),online=$('useAI').checked
      const current=()=>id===revision&&form.isConnected&&$('dialog').open
      if(privateInput(text)){reply.textContent='Bitte kurz formulieren und sensible Angaben entfernen.';return}
      reply.textContent=online?'KI liest deine Anfrage …':'Suche auf diesem Gerät …';send.disabled=true
      let a,source='Lokal'
      try{
        if(online){
          controller=new AbortController()
          const currentRequest=controller
          const timer=setTimeout(()=>currentRequest.abort(),15000)
          try{
            const res=await fetch('/api/ai',{method:'POST',body:text,credentials:'omit',headers:{'X-LJ':'5','X-LJ-Consent':'interpret'},signal:controller.signal,cache:'no-store'})
            if(res.ok)a=await res.json()
          }catch{}finally{clearTimeout(timer)}
          if(!current())return
          $('useAI').checked=false
          source=valid(a)&&a.action!=='help'?'KI · bitte prüfen':'KI ohne Ergebnis · lokal'
        }
        if(!valid(a)||a.action==='help')a=local(text)
        if(!valid(a)||a.action==='help')return reply.textContent=source+' · Probiere ein Beispiel oder formuliere eine einzelne Aktion.'
        const route=a.action==='route',challenge=a.action==='challenge',fields={}
        if(route||challenge){
          a.date=a.day==='tomorrow'?ctx.tomorrow():!a.day||a.day==='today'?ctx.today():a.day
          if(a.date<$('date').min||a.date>$('date').max||new Date(a.date+'T12:00Z').toISOString().slice(0,10)!==a.date)throw Error('Fahrplan nur vom 13.12.2026 bis 10.04.2027 verfügbar.')
          if(!a.time&&a.date!==ctx.today())a.time='08:00'
          if(challenge&&!a.time)a.time=$('start').value
          a.goal??=challenge?'coverage':'balanced'
          a.buffer??=3
        }
        if(route&&!a.from)a.from='GPS'
        if(challenge&&!a.from)a.from=ctx.start()
        for(const k of ['from','to']){
          if(!a[k])continue
          fields[k]=await lookup(a[k],ctx.stops().filter(s=>k!=='from'||route||s.board),!route)
          if(!current())return
          if(!fields[k].length)throw Error('Kein Treffer für „'+a[k]+'“. Versuche eine Haltenummer oder nutze die Ortssuche.')
        }
        const summary=[names[a.action]]
        if(route||challenge)summary.push(a.date+' · '+(a.arrive?'Ankunft ':'Abfahrt ')+(a.time||'jetzt')+' · '+objectives[a.goal]+' · '+a.buffer+' Min. Puffer')
        if(challenge)summary.push((a.hours||$('hours').value)+' Stunden · bisherige Linienfilter und Gehoptionen bleiben aktiv. '+ctx.storage())
        if(route&&gps(a.from))summary.push('Standort erst nach Bestätigung abfragen. Die Berechnung läuft auf dem Gerät.')
        if(route)summary.push('Neue Suche ohne Zwischenziele. Die übrigen Geh- und Umstiegsoptionen bleiben aktiv.')
        if(a.action==='save')summary.push(ctx.storage())
        if(challenge&&a.day===undefined)summary.push('Ohne Datumsangabe gilt heute.')
        if(a.action==='route'&&$('jLive').checked||challenge&&$('alerts').checked)summary.push('Live-Hinweise senden Haltenummern an Winnipeg Transit.')
        if(a.action==='departures')summary.push('Haltenummer an Winnipeg Transit senden')
        reply.textContent=source
        panel.innerHTML='<strong>'+esc(summary.shift())+'</strong>'+summary.map(s=>'<small>'+esc(s)+'</small>').join('')
        const inputs={}
        for(const [k,options] of Object.entries(fields)){
          const label=document.createElement('label'),select=document.createElement('select')
          label.textContent=k==='to'?'Ziel':'Start'
          if(options.length>1)select.add(new Option('Treffer auswählen …',''))
          options.forEach((p,i)=>select.add(new Option([p.name,p.id?'#'+p.id:p.address||p.district].filter(Boolean).join(' · '),i)))
          inputs[k]=select;label.append(select);panel.append(label)
        }
        const run=document.createElement('button')
        run.className='primary';run.type='button';run.textContent=names[a.action];run.id='runCommand'
        const update=()=>run.disabled=Object.values(inputs).some(i=>i.value==='')
        Object.values(inputs).forEach(i=>i.onchange=update);update();panel.append(run)
        run.onclick=async()=>{
          if(!current()||run.disabled)return
          const chosen={}
          for(const k of Object.keys(inputs))chosen[k]=fields[k][inputs[k].value]
          run.disabled=true
          try{
            for(const k of Object.keys(chosen))if(chosen[k].gps)chosen[k]=await ctx.locate()
            if(!current())return
            stop();ctx.close();await ctx.execute(a,chosen)
          }catch(e){if(current()){reply.textContent=e.message;update()}else ctx.note(e.message)}
        }
        run.scrollIntoView({block:'nearest'})
      }catch(e){if(current())reply.textContent=e.message}
      finally{if(current())send.disabled=false}
    }
    input.focus()
  }
}
