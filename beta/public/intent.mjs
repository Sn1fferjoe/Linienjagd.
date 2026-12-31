// Shared by server and browser. Never treat text as markup, selectors or code.
export const actions = ['route','challenge','missed','departures','remaining','save','map','stats','archive','account','planner','tour','journey','light','dark','help']
export function valid(a){
  if(!a || Object.getPrototypeOf(a)!==Object.prototype || !actions.includes(a.action))return false
  const allowed = ['action']
  if(['route','challenge','departures'].includes(a.action))allowed.push('from')
  if(['route','challenge'].includes(a.action))allowed.push('to','day','time','goal','buffer')
  if(a.action==='route')allowed.push('arrive')
  if(a.action==='challenge')allowed.push('hours')
  if(Object.keys(a).some(k=>!allowed.includes(k)))return false
  for(const k of ['from','to'])if(k in a && (typeof a[k]!=='string'||!a[k].trim()||a[k].length>75||!/^[-\p{L}\p{N} .,'’#&()\/]+$/u.test(a[k])))return false
  if(a.action==='route'&&!a.to)return false
  if(a.action==='departures'&&a.from&&/^(gps|hier|here|my location|mein standort)$/i.test(a.from))return false
  if(a.day!==undefined&&!['today','tomorrow'].includes(a.day)&&!(typeof a.day==='string'&&/^20\d\d-\d\d-\d\d$/.test(a.day)))return false
  if('time' in a && !(typeof a.time==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(a.time)))return false
  if('arrive' in a && (typeof a.arrive!=='boolean'||(a.arrive&&!a.time)))return false
  if('goal' in a && !(a.action==='route'?['balanced','walk','few','fast','safe']:['coverage','walk','fast','safe']).includes(a.goal))return false
  if('buffer' in a && (!Number.isInteger(a.buffer)||a.buffer<0||a.buffer>15))return false
  return !('hours' in a)||[1,2,4,6,8,12,16,18,24,36,48].includes(a.hours)
}
export function privateInput(s){
  return typeof s!=='string'||!s.trim()||s.length>280||/@|[a-f\d]{32,}|\d{8,}|\b(?:password|secret|anmeldecode|token|passwort|api.key)\b|-?\d{1,3}\.\d{4,}/i.test(s)
}
export function local(s){
  const t=s.trim().replace(/[?!.]+$/,'').toLowerCase()
  for(const [pattern,action] of [[/bus verpasst|missed (my |the )?bus/,'missed'],[/fehl(en|ende)|remaining/,'remaining'],[/statistik|stats/,'stats'],[/dunkle karte|dark map/,'dark'],[/helle karte|light map/,'light'],[/^(?:netzkarte|karte|map)$/,'map'],[/^(?:archiv|archive)$/,'archive'],[/^(?:speichern|save)$/,'save']])if(pattern.test(t))return {action}
  const dep=t.match(/^(?:abfahrten|live|departures)(?: ab| at)?\s+#?(\d{4,6})$/)
  if(dep)return {action:'departures',from:dep[1]}
  const quick=t.match(/^(?:plane (?:mir )?(?:eine )?route (?:nach|zu|zum|zur)|bring mich (?:nach|zu|zum|zur)|take me to|directions to|route to) (.+?)(?: (morgen|tomorrow|today|heute))?(?: (?:um|at) (\d{1,2})(?::(\d\d))?(?: uhr)?)?$/)
  if(quick)return {action:'route',from:'GPS',to:quick[1],day:/morgen|tomorrow/.test(quick[2])?'tomorrow':'today',...(quick[3]?{time:quick[3].padStart(2,'0')+':'+(quick[4]||'00')}:{})}
  const r=t.match(/^(?:route )?(?:von|from) (.+?) (?:nach|zu|to) (.+?)(?: (morgen|tomorrow|today|heute))?(?: (?:um|at) (\d{1,2})(?::(\d{2}))?(?: uhr)?)?$/)
  if(r)return {action:'route',from:r[1],to:r[2],day:/morgen|tomorrow/.test(r[3])?'tomorrow':'today',...(r[4]?{time:r[4].padStart(2,'0')+':'+(r[5]||'00')}:{})}
  const challengeText=t.replace(/^(?:plane (?:mir )?(?:meine |eine )?|plan (?:my |a )?)?challenge (ab|from) (.+?) (um|at) (\d{1,2}(?::\d\d)?)(?: uhr)?(?:[.!]? ich möchte möglichst alle buslinien schaffen| mit möglichst vielen linien| to ride as many lines as possible)?$/, 'challenge $1 $2 $3 $4')
  const c=challengeText.match(/^(?:plane (?:mir )?(?:eine )?)?challenge (?:ab|from) (.+?) (?:um|at) (\d{1,2})(?::(\d\d))?(?: uhr)?(?: mit möglichst vielen linien)?(?:(?: und| mit) (\d{1,2}|ein|zwei|drei|vier|fünf) minuten? (?:umstiegszeit|puffer|umstieg))?$/)
  if(c){
    const minutes={ein:1,zwei:2,drei:3,vier:4,fünf:5}
    return {action:'challenge',from:c[1],time:c[2].padStart(2,'0')+':'+(c[3]||'00'),goal:'coverage',...(c[4]?{buffer:minutes[c[4]]??Number(c[4])}:{})}
  }
  return {action:'help'}
}
