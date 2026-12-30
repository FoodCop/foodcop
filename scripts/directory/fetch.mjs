import {readFile,mkdir,writeFile,rename} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'

// Raw public inputs are local caches. Never replace the moderated launch snapshot.
const cache=new URL('./cache/',import.meta.url)
await mkdir(cache,{recursive:true})
async function json(url,attempts=3){
 for(let attempt=0;attempt<attempts;attempt++){
  try{
   const res=await fetch(url,{headers:{'User-Agent':'FUZO Toronto restaurant directory/1.0'},signal:AbortSignal.timeout(90000)})
   if(!res.ok)throw Error('HTTP '+res.status)
   return await res.json()
  }catch(e){
   if(attempt===attempts-1)throw e
   await delay(3000*(attempt+1))
  }
 }
}
async function save(name,data){
 const tmp=new URL(name+'.part',cache)
 await writeFile(tmp,JSON.stringify(data))
 await rename(tmp,new URL(name+'.json',cache))
}
if(process.argv.includes('--osm')){
 const venues=new Map()
 if(process.argv.includes('--extend')){
  const old=JSON.parse(await readFile(new URL('osm.json',cache),'utf8'))
  for(const p of old)venues.set(p.id,p)
 }
 const boxes=process.argv.filter(arg=>arg.startsWith('--box=')).map(arg=>arg.slice(6))
 for(const box of boxes.length?boxes:['43.575,-79.65,43.70,-79.40','43.575,-79.40,43.70,-79.11','43.70,-79.65,43.86,-79.40','43.70,-79.40,43.86,-79.11']){
  if(!/^[0-9.,-]+$/.test(box))throw Error('Invalid box')
  const q='[out:json][timeout:45];nwr["amenity"~"^(restaurant|fast_food)$"]["name"]('+box+');out center;'
  try{
  const {elements,remark}=await json('https://overpass.private.coffee/api/interpreter?data='+encodeURIComponent(q),1)
  if(remark||!elements?.length)throw Error(remark||'No OSM results')
  for(const r of elements){
   const id=r.type+'/'+r.id
   venues.set(id,{id,lat:(r.center??r).lat,lng:(r.center??r).lon,
    name:r.tags.name,number:r.tags['addr:housenumber'],cuisine:r.tags.cuisine,hours:r.tags.opening_hours})
  }
  console.log(box,venues.size)
  }catch(e){console.warn('OSM coverage gap',box,e.message)}
  await delay(3000)
 }
 if(!venues.size)throw Error('No OSM coverage. Retry or use prepare.mjs --no-osm.')
 const elements=[...venues.values()]
 await save('osm',elements)
 console.log('OSM venues',elements.length)
}else{
 const url=new URL('https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/datastore_search')
 url.search=new URLSearchParams({resource_id:'75dbb3ff-8281-4f03-9de2-bd1214761302',fields:'_id,estId,oldEstId,estName,address,latitude,longitude,inspectionDate,inspectionStatus',sort:'_id asc',limit:'10000'})
 const rows=[]
 let total
 do{
  url.searchParams.set('offset',String(rows.length))
  const {result}=await json(url)
  if(!result?.records?.length || (total!=null && total!==result.total))throw Error('DineSafe changed or returned incomplete data. Retry.')
  total=result.total
  for(const r of result.records){
   if(rows.length && Number(r._id)<=Number(rows.at(-1)._id))throw Error('Unexpected page order')
   rows.push(r)
  }
  console.log(rows.length,'of',total)
 }while(rows.length<total)
 await save('dinesafe',rows)
}
