// All remote targets are fixed by the operator. Only the explicitly selected
// endpoints, date, waypoints and walking speed leave the browser for planning.
const query=`query Journey($origin:PlanLabeledLocationInput!,$destination:PlanLabeledLocationInput!,
  $dateTime:PlanDateTimeInput!,$preferences:PlanPreferencesInput!,$via:[PlanViaLocationInput!]) {
  planConnection(origin:$origin,destination:$destination,dateTime:$dateTime,
   preferences:$preferences,via:$via,first:12,modes:{direct:[WALK],transit:{transit:[{mode:BUS}]}}){
    edges{node{legs{
      mode distance headsign startTime endTime legGeometry{points}
      from{name lat lon stop{gtfsId}} to{name lat lon stop{gtfsId}}
      route{gtfsId shortName} trip{gtfsId wheelchairAccessible}
      intermediatePlaces{name lat lon stop{gtfsId}}
    }}}
  }
}`
export function inCity(p){
  return Number.isFinite(p?.lat)&&Number.isFinite(p.lon)&&p.lat>49.68&&p.lat<50.08&&p.lon>-97.5&&p.lon< -96.88
}
const validStop=id=>typeof id==='string'&&/^\d{4,6}$/.test(id)
export function otpBody(o,feed){
  if(!/^202[67]-\d\d-\d\d$/.test(o.date)||o.date<'2026-12-13'||o.date>'2027-04-10'||
    !Number.isInteger(o.at)||o.at<0||o.at>=86400||!Number.isFinite(o.speed)||o.speed<2||o.speed>6||
    !Array.isArray(o.via)||o.via.length>4||o.via.some(p=>!validStop(p?.id)))throw Error('query')
  const location=p=>{
    if(validStop(p.id))return {location:{stopLocation:{stopLocationId:feed+':'+p.id}}}
    if(!inCity(p))throw Error('coordinates')
    return {location:{coordinate:{latitude:p.lat,longitude:p.lon}}}
  }
  const time=new Date(o.at*1000).toISOString().slice(11,19)
  // MBT is UTC-05 throughout this archive (gov.mb.ca/timechange).
  const vars={origin:location(o.from),destination:location(o.to),
    dateTime:{[o.arrive?'latestArrival':'earliestDeparture']:o.date+'T'+time+'-05:00'},
    preferences:{street:{walk:{speed:o.speed/3.6}}},
    via:o.via.map(p=>({passThrough:{stopLocationIds:[feed+':'+p.id]}}))}
  return {query:o.arrive?query.replace('first:12','last:12'):query,variables:vars}
}
export async function routing(request,env,json,remote=fetch){
  const url=new URL(request.url),address=url.pathname==='/api/address'
  if(request.method!=='POST'||request.headers.get('Origin')!==url.origin||request.headers.get('X-LJ')!=='5')return json({},403)
  if(!address&&!env.OTP_URL)return json({available:false})
  if(Number(request.headers.get('content-length'))>4096)return json({},413)
  let endpoint,init={}
  try{
    const raw=await request.text()
    if(raw.length>4096)return json({},413)
    if(address){
      const q=raw.trim()
      if(q.length<3||q.length>90||!/^\d[\p{L}\d .'-]+$/u.test(q))return json({},400)
      endpoint=new URL('https://data.winnipeg.ca/resource/cam2-ii3u.geojson')
      endpoint.searchParams.set('$q',q)
      endpoint.searchParams.set('$limit','12')
    }else{
      endpoint=new URL(env.OTP_URL)
      if(endpoint.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(endpoint.hostname))throw Error()
      init={method:'POST',headers:{'content-type':'application/json',...(env.OTP_TOKEN?{Authorization:'Bearer '+env.OTP_TOKEN}:{})},
        body:JSON.stringify(otpBody(JSON.parse(raw),env.OTP_FEED||'WPG'))}
    }
  }catch{return json({},400)}
  try{
    const res=await remote(endpoint,{...init,redirect:'error',signal:AbortSignal.timeout(2600)})
    if(!res.ok)throw Error()
    const data=await res.json()
    if(address){
      const items=(data.features||[]).map(({properties:p,geometry:g})=>{
        const [lon,lat]=g?.coordinates||[]
        const name=p.full_address||p.street_address||[p.street_number,p.street_name,p.street_type].filter(Boolean).join(' ')
        return {name,lat,lon}
      }).filter(p=>p.name&&inCity(p))
      return json({items})
    }
    if(data.errors?.length||!data.data?.planConnection?.edges)throw Error()
    return json({available:true,plans:data.data.planConnection.edges.map(e=>e.node.legs)})
  }catch{return json({available:false},502)}
}
