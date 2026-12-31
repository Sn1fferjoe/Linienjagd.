// This release routes on-device. Only explicit civic address lookups go to the City.
export function inCity(p){
  return Number.isFinite(p?.lat)&&Number.isFinite(p.lon)&&p.lat>49.68&&p.lat<50.08&&p.lon>-97.5&&p.lon< -96.88
}
const suffixes={STREET:'ST',AVENUE:'AVE',BOULEVARD:'BLVD',ROAD:'RD',DRIVE:'DR',CRESCENT:'CRES',LANE:'LANE',PLACE:'PL',COURT:'CRT',HIGHWAY:'HWY',TERRACE:'TERR',PARKWAY:'PKY'}
export function civic(text){
  return text.trim().toUpperCase().replace(/,?\s+WINNIPEG(?:,? MB)?$/,'').replace(/\./g,'').replace(/\s+/g,' ')
    .replace(/ [A-Z]+(?= (?:N|S|E|W)$|$)/,word=>' '+(suffixes[word.slice(1)]||word.slice(1)))
}
export async function routing(request,env,json,remote=fetch){
  if(request.method!=='POST')return json({},405)
  const q=civic(await request.text())
  if(q.length<3||q.length>90||!/^\d[\p{L}\d .'-]+$/u.test(q))return json({},400)
  const endpoint=new URL('https://data.winnipeg.ca/resource/cam2-ii3u.geojson')
  endpoint.searchParams.set('$q',q)
  endpoint.searchParams.set('$limit','12')
  try{
    const res=await remote(endpoint,{redirect:'error',signal:AbortSignal.timeout(7500)})
    if(!res.ok)throw Error()
    const data=await res.json()
      const items=(data.features||[]).map(({properties:p,geometry:g})=>{
        const [lon,lat]=g?.coordinates||p.point?.coordinates||[]
        const name=p.street_address||p.full_address||[p.street_number,p.street_name,p.street_type].filter(Boolean).join(' ')
        return {name,lat,lon}
      }).filter(p=>p.name&&inCity(p))
      return json({items:[...new Map(items.map(item=>[item.name,item])).values()]})
    
  }catch{return json({available:false},502)}
}
