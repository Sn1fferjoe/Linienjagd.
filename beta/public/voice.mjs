import {$} from './icons.mjs'
export function voice(input,lang,report){
  const Speech=window.SpeechRecognition||window.webkitSpeechRecognition,synth=window.speechSynthesis
  const mic=$('speak'),mute=$('mute51'),read=$('read51'),cancel=$('cancel51')
  let recorder,timer,allowed=false
  function finish(){
    clearTimeout(timer)
    const old=recorder
    recorder=null
    mic.textContent='Diktieren';mic.setAttribute('aria-pressed','false');cancel.hidden=true
    return old
  }
  function stop(){
    synth?.cancel()
    try{finish()?.abort()}catch{}
  }
  function hidden(){if(document.hidden){stop();report('Pausiert · Aufnahme gestoppt.')}}
  document.addEventListener('visibilitychange',hidden)
  read.disabled=!synth
  mute.onclick=()=>{read.checked=false;stop();report('Ton und Mikrofon aus.')}
  read.onchange=()=>{if(!read.checked)synth?.cancel()}
  cancel.onclick=()=>{stop();report('Aufnahme verworfen.')}
  if(!Speech){mic.disabled=true;mic.textContent='Diktat nicht verfügbar'}
  mic.onclick=()=>{
    if(recorder){recorder.stop();return}
    if(!allowed&&!confirm('Der Browser kann Audio an seinen Sprachdienst senden. Aufnahme bis Stopp oder höchstens 20 Sekunden. Text vor dem Absenden prüfen.'))return
    allowed=true
    input.dispatchEvent(new Event('input'))
    stop()
    try{
      const r=recorder=new Speech()
      r.lang=lang();r.continuous=false;r.interimResults=true
      mic.textContent='Stopp';mic.setAttribute('aria-pressed','true');cancel.hidden=false
      report('Höre zu …')
      r.onresult=e=>{
        if(recorder!==r)return
        const result=e.results[0],text=result[0].transcript.slice(0,280)
        if(!result.isFinal)return report(text)
        input.value=text;input.dispatchEvent(new Event('input'));report('Text prüfen und senden.');input.focus();finish()?.abort()
      }
      r.onend=()=>{if(recorder===r){finish();if(!input.value)report('Keine Eingabe. Erneut versuchen oder tippen.')}}
      r.onerror=()=>{if(recorder===r){stop();report('Kein Diktat möglich. Bitte tippen.')}}
      timer=setTimeout(()=>{stop();report('Zeit abgelaufen. Bitte erneut starten.')},20000)
      r.start()
    }catch{stop();report('Bitte tippen.')}
  }
  return {stop,dispose(){stop();document.removeEventListener('visibilitychange',hidden)},say(text){
    if(!read.checked||!synth||document.hidden||recorder)return
    synth.cancel()
    const u=new SpeechSynthesisUtterance(text);u.lang=lang();synth.speak(u)
  }}
}
