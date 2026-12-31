import {valid,local,privateInput} from './intent.mjs'
const help=()=>({action:'help'})
const goals=[
  [/\b(wenig(?:er)? (?:gehen|laufen|fußweg)|less walking|walk less|short walks?)\b/,'walk'],
  [/\b(wenig(?:er)? umstiege|fewer (changes|transfers))\b/,'few'],
  [/\b(schnell(?:er|ste)?|fast(?:er|est)?)\b/,'fast'],
  [/\b(mehr reserve|sicherer|safer|more slack)\b/,'safe']
]
export function understand(raw,previous){
  if(privateInput(raw))return help()
  let s=raw.trim().toLowerCase().replace(/[?!.]+$/,'').replace(/^(?:please |bitte |und |and |ok,? |dann )+/,'').replace(/,? (bitte|please)$/,'')
  if(/\b(delete|löschen|lösche|ignore|ignoriere|vergiss|do not|nicht|don't)\b/.test(s))return help()
  if(/^(?:öffne |show |show me |open |zeige? (?:mir )?(?:die )?)?(?:the )?(network map|karte|map|netzkarte)$/.test(s))return {action:'map'}
  if(/^(?:my |meine )?(?:progress|fortschritt|statistik|statistics|stats)$/.test(s))return {action:'stats'}
  if(/^(?:what's left|what lines are left|offene linien|welche linien sind noch offen)$/.test(s))return {action:'remaining'}
  if(/^(?:i missed it|missed it|verpasst|ich habe (?:den |meinen )?bus verpasst|neu planen|replan)$/.test(s))return {action:'missed'}
  if(/^(?:save (?:this|trip|route)|(?:tour|route|fahrt) speichern)$/.test(s))return {action:'save'}
  if(/^(?:challenge|planer|planner)$/.test(s))return {action:'planner'}
  if(/^(?:tour|meine tour|my tour)$/.test(s))return {action:'tour'}
  if(/^(?:konto|account)$/.test(s))return {action:'account'}
  if(/^(?:journey|a nach b|trip planner)$/.test(s))return {action:'journey'}
  const departure=s.match(/^(?:wann (?:fährt|kommt) der nächste bus|(?:next )?(?:departures|bus|abfahrten|abfahrt|live))(?: (?:an|ab|at|from|von|für))?(?: (?:stop |halte(?:stelle)? )?#?(.+))?$/)
  if(departure&&!s.includes('verpasst'))return {action:'departures',...(departure[1]?{from:departure[1]}:{})}
  if(previous?.action==='route'&&/^(?:alternative|alternativen|compare|vergleichen|andere verbindung|other options)$/.test(s))return {...previous}
  if(previous?.action==='route'&&/^(?:zurück|rückweg|return trip|reverse|back)$/.test(s)){
    if(!previous.from||/^(?:gps|hier|here)$/.test(previous.from))return help()
    const {arrive,time,...base}=previous
    return {...base,from:previous.to,to:previous.from}
  }
  const relative=s.match(/^(\d{1,3}) (?:min|minutes?|minuten?) (später|früher|later|earlier)$/)
  if(relative&&previous?.time){
    const [h,m]=previous.time.split(':').map(Number)
    const at=h*60+m+Number(relative[1])*(/later|später/.test(relative[2])?1:-1)
    if(at<0||at>=1440)return help()
    return {...previous,time:String(Math.floor(at/60)).padStart(2,'0')+':'+String(at%60).padStart(2,'0')}
  }
  const patch={}
  s=s.replace(/^ich (?:möchte|will) (?:ab|von) (.+?) (um .+?) (?:möglichst )?(?:viele|alle) (?:bus)?linien (?:schaffen|fahren)/,'challenge ab $1 $2')
     .replace(/^(?:ich möchte |ich will |i want to )?(?:eine |a )?challenge/,'challenge')
     .replace(/^(?:ich muss |ich will |i need to get |i want to go )(?=von |from )/,'')
     .replace(/(?:mit möglichst vielen linien|to ride as many lines as possible)$/,'').trim()
  const numbers={ein:1,zwei:2,drei:3,vier:4,fünf:5,one:1,two:2,three:3,four:4,five:5}
  s=s.replace(/\b(ein|zwei|drei|vier|fünf|one|two|three|four|five)(?= min)/g,w=>numbers[w])
  function extract(re,fn){
    s=s.replace(re,(...m)=>{fn(...m);return ' '}).trim().replace(/\s+/g,' ')
  }
  for(const [pattern,goal] of goals)extract(pattern,()=>patch.goal=goal)
  extract(/\b(?:mit |with )?(\d{1,2}) (?:min(?:uten?|utes?)?\.? )?(?:puffer|buffer|umstiegszeit)\b/,(_,v)=>patch.buffer=+v)
  extract(/\b(?:für |for )?(\d{1,2}) (?:stunden?|hours?)\b/,(_,v)=>patch.hours=+v)
  extract(/\b(heute|today|morgen|tomorrow|20\d\d-\d\d-\d\d)\b/,(_,d)=>patch.day=/heute|today/.test(d)?'today':/tomorrow|morgen/.test(d)?'tomorrow':d)
  extract(/\b(arrive by|ankunft um|bis|by|um|at) (\d{1,2})(?::(\d\d))?(?: ?(am|pm|uhr))?\b/,(_,prefix,h,m,am)=>{
    let hour=+h
    if(am==='am'||am==='pm')hour=hour<1||hour>12?99:hour%12+(am==='pm'?12:0)
    patch.time=String(hour).padStart(2,'0')+':'+(m||'00')
    if(/by|bis|ankunft/.test(prefix))patch.arrive=true
  })
  s=s.replace(/^(?:wie komme ich |how do i get |i want to go |ich möchte |(?:plane?|find|suche) (?:mir )?(?:eine? |a )?(?=route|challenge|von|from))/, '').replace(/[, ]*(?:und|and|mit|with|aber|but|,)$/,'').trim()
  const challenge=s.match(/^(?:eine |my |meine |a )?challenge(?: (?:ab|von|from) (.+))?$/)
  let a=challenge?{action:'challenge',...(challenge[1]?{from:challenge[1]}:{})}:local(s)
  if(a.action==='help'&&/^(?:nach|to|zum|zur|zu) .+/.test(s)&&!previous){
    a={action:'route',from:'GPS',to:s.replace(/^\S+ /,'')}
  }
  if(a.action==='help'&&previous){
    const change=s.match(/^(?:stattdessen |instead )?(nach|to|ab|von|from) (.+)$/)
    if(change)patch[/nach|^to$/.test(change[1])?'to':'from']=change[2]
    if(change||(!s||/^(?:lieber|stattdessen|instead|aber|make it|what about|wie wäre es|doch|with|mit|but)$/.test(s))&&Object.keys(patch).length){
      a={...previous}
      if(patch.time&&!patch.arrive)delete a.arrive
    }
  }
  if(['route','challenge'].includes(a.action))Object.assign(a,patch)
  return valid(a)?a:help()
}
export function steps(text,previous){
  const parts=text.split(/\s+(?:und dann|and then|danach|then)\s+|\s*;\s*/i)
  if(parts.length>5||privateInput(text))return [help()]
  const plan=[]
  for(const part of parts){
    const a=understand(part,previous)
    if(!valid(a)||a.action==='help')return [help()]
    if(['challenge','route'].includes(a.action))previous=a
    plan.push(a)
  }
  return plan
}
export function reminder(t,now){
  const r=t?.plan?.rides[t.cursor]
  if(!r||!t.started||t.ended||!Number.isFinite(now))return
  const left=r.dep-now,after=t.options.start+t.options.duration-now
  if(after<=0)return {kind:'end',text:'Das Zeitfenster deiner Challenge ist abgelaufen.'}
  if(left<0&&left>=-900)return {kind:'miss',text:'Planabfahrt '+r.line+' liegt zurück. Noch am Halt? Prüfe die Abfahrt oder plane den Rest neu.'}
  if(left>=0&&left<=300)return {kind:'soon',text:'Linie '+r.line+' ab '+r.from.name+' in '+Math.ceil(left/60)+' Min. laut Fahrplan.'}
  if(after<=1800)return {kind:'end',text:'Noch '+Math.ceil(after/60)+' Minuten bis zum geplanten Ende.'}
}
