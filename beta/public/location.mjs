// Positions live in memory. Never write a trail, or transmit coordinates to a router.
export function gpsPoint({coords}){
  const {latitude:lat,longitude:lon,accuracy}=coords
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||!(accuracy>=0)||!Number.isFinite(accuracy))throw Error('Keine gültige Position. Bitte auf der Karte wählen.')
  if(lat<=49.68||lat>=50.08||lon<=-97.5||lon>=-96.88)throw Error('Außerhalb von Winnipeg. Wähle einen Ort im Stadtgebiet.')
  if(accuracy>1000)throw Error('Standort zu ungenau. Bitte einen Kartenpunkt wählen.')
  return {lat,lon,accuracy:Math.ceil(accuracy),name:'Mein Standort',gps:true}
}
const geoError=e=>Error(e?.code===1?'Standortzugriff abgelehnt. Öffne den Link direkt in Safari und prüfe die Standortfreigabe für diese Website und die Ortungsdienste.':e?.code===3?'Zeitüberschreitung. Erneut versuchen oder Punkt auf der Karte wählen.':'Keine Position verfügbar. Öffne die Seite in Safari und prüfe die Ortungsdienste. Alternativ auf die Karte tippen.')
const settings={enableHighAccuracy:true,timeout:11000,maximumAge:5000}
const fallback={enableHighAccuracy:false,timeout:16000,maximumAge:20000}
function service(){
  try{return globalThis.isSecureContext===false?null:globalThis.navigator?.geolocation}catch{return null}
}
export function locate(geo=service()){
  return new Promise((resolve,reject)=>{
    if(!geo)return reject(geoError({}))
    function request(low){
      const fail=e=>{
        if(!low&&e.code!==1)return request(true)
        reject(geoError(e))
      }
      try{
        geo.getCurrentPosition(pos=>{
          try{resolve(gpsPoint(pos))}catch(e){if(!low&&pos.coords.accuracy>1000)request(true);else reject(e)}
        },fail,low?fallback:settings)
      }catch(e){reject(geoError(e))}
    }
    request(false)
  })
}
export function tracker(onUpdate,onError,geo=service()){
  let id=null,revision=0
  const stop=()=>{
    revision++
    if(id!==null)geo.clearWatch(id)
    id=null
  }
  function start(low=false){
    stop()
    if(!geo)return onError(geoError({}))
    const token=revision
    const fail=e=>{
      if(token!==revision)return
      if(!low&&(e.code===2||e.code===3))return start(true)
      stop();onError(e instanceof Error&&!e.code?e:geoError(e))
    }
    try{
      const handle=geo.watchPosition(pos=>{
        if(token!==revision)return
        try{onUpdate(gpsPoint(pos))}catch(e){
          if(!low&&pos.coords?.accuracy>1000)return start(true)
          fail(e)
        }
      },fail,low?fallback:settings)
      if(token===revision)id=handle
      else geo.clearWatch(handle)
    }catch(e){fail(e)}
  }
  return {stop,start,get running(){return id!==null}}
}
export function withoutGPS(opts,plan){
  const options=structuredClone(opts),copy=structuredClone(plan)
  if(options.from.gps){
    options.from=copy.rides[0].from
    copy.rides[0].walk=null
    copy.dep=copy.rides[0].dep
    if(!options.arrive)options.at=Math.max(0,Math.min(86399,copy.dep))
  }
  if(options.to.gps){
    options.to=copy.rides.at(-1).to
    copy.exit=null
    copy.arr=copy.rides.at(-1).arr
    if(options.arrive)options.at=Math.max(0,Math.min(86399,copy.arr))
  }
  copy.meters=copy.rides.reduce((n,r)=>n+(r.walk?.meters||0),copy.exit?.meters||0)
  copy.duration=copy.arr-copy.dep
  return {options,copy}
}
