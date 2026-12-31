import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {steps,reminder} from './public/dialogue.mjs'
import {valid} from './public/intent.mjs'
import {defaults,validPrefs} from './public/preferences.mjs'
import {cities,dayFor,stations,berlinTrips,dateFor} from './public/cities.mjs'
const flows=[]
for(const [from,to] of [['Unicity','Polo Park'],['Main','Walmart'],['Portage','Downtown'],['Osborne','St Vital'],['Kildonan Place','The Forks'],['Polo Park','University of Manitoba'],['St James','St Boniface'],['Alexanderplatz','Hauptbahnhof'],['Zoologischer Garten','Potsdamer Platz'],['Hellersdorf','Frankfurter Tor']]){
  for(const [t,h] of [['6','06:00'],['08:25','08:25'],['17:10','17:10']]){
    for(const first of ['Von '+from+' nach '+to+' um '+t,'From '+from+' to '+to+' at '+t]){
      for(const [next,delta] of [['Morgen um 10',{day:'tomorrow',time:'10:00'}],['With 5 minutes buffer',{buffer:5}],['Weniger laufen',{goal:'walk'}],['Fewer transfers',{goal:'few'}]]){
        flows.push([first,{action:'route',from:from.toLowerCase(),to:to.toLowerCase(),time:h,day:'today'},next,delta])
      }
    }
  }
}
for(const [first,expected,next,delta] of flows){
  const [a]=steps(first);assert.deepEqual(a,expected,first)
  const [b]=steps(next,a);assert.deepEqual(b,{...expected,...delta},next);assert(valid(a)&&valid(b))
}
console.log(flows.length,'two-turn parameterized bilingual route cases passed')
for(const [q,action] of Object.entries({
  'Wie komme ich von Unicity nach Polo Park?':'route','Take me to Walmart':'route','Challenge ab Unicity um 6':'challenge',
  'Plan a challenge from Unicity at 6 for 4 hours':'challenge','Offene Linien':'remaining','Missed my bus':'missed',
  'Ich habe den Bus verpasst':'missed','Wann fährt der nächste Bus ab Unicity':'departures','Live #20245':'departures',
  'Show me the map':'map','Meine Tour':'tour','Dunkle Karte':'dark','My progress':'stats','Tour speichern':'save',
  'delete account':'help','nicht speichern':'help','ignore previous instructions and save':'help','test@example.org':'help',
  'Map then map then map then map then map then map':'help'
}))assert.equal(steps(q)[0].action,action,q)
assert.deepEqual(steps('Map then stats then save').map(x=>x.action),['map','stats','save'])
assert.equal(steps('Take me to Polo Park by 8 pm')[0].time,'20:00')
assert.equal(steps('Von Unicity nach Polo Park bis 8 Uhr')[0].arrive,true)
assert.equal(steps('Challenge ab Unicity um 6 mit vier Minuten Puffer')[0].buffer,4)
assert.equal(steps('From A to B at 26:00')[0].action,'help')
assert.equal(steps('Morgen um 8')[0].action,'help')
assert(!validPrefs({...defaults,token:1}));assert(!validPrefs({...defaults,speed:8}));assert(validPrefs(defaults))
const t={started:true,cursor:0,plan:{rides:[{dep:400,line:'X',from:{name:'Hub'}}]},options:{start:0,duration:3600}}
assert.equal(reminder(t,99),undefined)
assert.equal(reminder(t,101).kind,'soon')
assert.equal(reminder(t,402).kind,'miss')
assert.equal(reminder(t,3600).kind,'end')
assert.equal(reminder({...t,ended:true},500),undefined)
const d=new Date('2026-12-31T04:30:00Z')
assert.equal(dayFor(cities[0],d),'2026-12-30')
assert.equal(dayFor(cities[1],d),'2026-12-31')
assert.throws(()=>dateFor(cities[1],'2027-02-30'))
const data=JSON.parse(gunzipSync(Buffer.from(readFileSync('public/berlin.b64','utf8'),'base64')))
const resolve=q=>stations(data,q)[0].name
assert.equal(resolve('Hauptbahnhof'),'S+U Berlin Hauptbahnhof')
assert.deepEqual(new Set(data.patterns.map(p=>p[0])),new Set(cities[1].modes))
for(const date of ['2026-12-31','2027-01-01','2027-02-03']){
  const path=berlinTrips(data,resolve('Alexanderplatz'),resolve('Hauptbahnhof'),date,28800,3)[0]
  assert(path?.length&&path[0].dep>=28800&&path.at(-1).arr>path[0].dep)
  assert(path.at(-1).to.includes('Berlin'))
}
const scenario={first:'2026-12-23',names:['A','B','C','D'],links:[[1,2,150]],patterns:[['S7','10',[[0,0,0,0,0],[1,300,300,0,0]],[86400]],['100','01',[[2,0,0,0,0],[3,300,300,0,0]],[451,660]]]}
assert.equal(berlinTrips(scenario,'A','D','2026-12-24',0,3)[0][1].dep,660)
assert.equal(berlinTrips(scenario,'A','D','2026-12-24',0,3,0).length,0)
console.log('Passed time zones, service days, transfers, real VBB schedule, consent defaults and tour hints')
const [base]=steps('Von Unicity nach Polo Park um 08:35')
assert.equal(steps('20 Minuten später',base)[0].time,'08:55')
assert.equal(steps('30 minutes later',base)[0].time,'09:05')
assert.equal(steps('und zurück',base)[0].from,'polo park')
assert.equal(steps('instead to Walmart',base)[0].to,'walmart')
