// Contains information licensed under the Open Government Licence – Toronto.
// Optional OSM-derived tags © OpenStreetMap contributors, ODbL.
const clean=v=>String(v??'').normalize('NFKC').replace(/\bNone\b/gi,'').replace(/\s+/g,' ').trim()
const key=v=>clean(v).normalize('NFD').toLowerCase().replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]/gu,'')
const number=v=>clean(v).match(/^\d+[a-z]?\b/i)?.[0].toLowerCase()
const distance=(a,b)=>Math.hypot((a.lat-b.lat)*111000,(a.lng-b.lng)*80500)
const restaurant=/\b(restaurant|pizza|sushi|bistro|ramen|grill|trattoria|pizzeria|noodles?|burgers?|pho|tacos?|shawarma|dumplings?|bbq|steakhouse|kitchen|ristorante|eatery|biryani|diner|kebab|taqueria|sandwiches|fried chicken)\b/i
const categories={
 'sushi':['Japanese','Sushi'],'ramen':['Japanese','Ramen'],'pizza|pizzeria':['Pizza'],
 'burgers?':['Burgers'],'tacos?|taqueria':['Mexican','Tacos'],'pho':['Vietnamese','Pho'],
 'shawarma':['Shawarma'],'trattoria|ristorante':['Italian'],'biryani':['Biryani'],
 'grill':['Grill'],'bbq':['BBQ'],'steakhouse':['Steakhouse'],'noodles?':['Noodles'],
 'dumplings?':['Dumplings'],'diner':['Diner'],'fried chicken':['Fried chicken'],
}
const rules=Object.entries(categories).map(([pattern,tags])=>[new RegExp('\\b('+pattern+')\\b','i'),tags])
function cuisine(name,osm){
 const title=v=>v.replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase())
 const explicit=name.toLowerCase().match(/\b(italian|mexican|chinese|japanese|indian|korean|thai|greek|turkish|persian|ethiopian|vietnamese|jamaican|portuguese|caribbean|mediterranean|lebanese|french|filipino|pakistani|sri lankan|middle eastern)\b/g)??[]
 const inferred=rules.flatMap(([re,tags])=>re.test(name)?tags:[])
 const mapped=(osm?.cuisine??'').split(';').map(clean).filter(v=>/^[a-z_ -]{2,35}$/i.test(v))
 return [...new Set([...mapped.map(title),...explicit.map(title),...inferred])].slice(0,10)
}

const days=['Mo','Tu','We','Th','Fr','Sa','Su']
const dayKey=i=>['mon','tue','wed','thu','fri','sat','sun'][i]
// Accept one unambiguous shift per day. Do not flatten breaks or holiday rules.
export function parseHours(value){
 if(!value)return null
 const hours={},used=new Set()
 for(let part of (value==='24/7'?'Mo-Su 00:00-24:00':value).split(';')){
  part=part.trim()
  const m=part.match(/^(?:([A-Za-z,-]+) )?(off|([01]\d|2[0-3]):([0-5]\d)-((?:[01]\d|2[0-3]):[0-5]\d|24:00))$/)
  if(!m)return null
  for(const range of (m[1]??'Mo-Su').split(',')){
   const parts=range.split('-')
   const start=days.indexOf(parts[0]),end=days.indexOf(parts.at(-1))
   if(start<0||end<0||parts.length>2)return null
   for(let i=start;;i=(i+1)%7){
    if(used.has(i))return null
    used.add(i)
    if(m[2]!=='off'){
     const open=m[3]+':'+m[4]
     if(open===m[5])return null
     hours[dayKey(i)]={closed:false,open,close:m[5]==='24:00'?'00:00':m[5]}
    }
    if(i===end)break
   }
  }
 }
 if(!Object.keys(hours).length)return null
 for(let i=0;i<7;i++)hours[dayKey(i)]??={closed:true,open:'09:00',close:'17:00'}
 return hours
}

function index(records){
 const byName=new Map()
 const add=p=>{
  const k=key(p.name)
  if(!byName.has(k))byName.set(k,[])
  byName.get(k).push(p)
 }
 records.forEach(add)
 return {add,near:p=>(byName.get(key(p.name))??[]).filter(r=>{
  const n=number(p.address),other=number(r.address??r.number)
  return (!n||!other||n===other)&&distance(r,p)<=50
 })}
}

export function prepare(records,existing,osm=[],asOf=new Date().toISOString().slice(0,10)){
 const latest=new Map(),excluded={},reject=reason=>{excluded[reason]=(excluded[reason]??0)+1}
 const aliases=new Map()
 for(const r of records){
  const old=clean(r.oldEstId),current=clean(r.estId)
  if(/^\d+$/.test(old)&&/^[a-zA-Z0-9]{1,40}$/.test(current)&&old!==current)aliases.set(old,current)
 }
 for(const r of records){
  const raw=clean(r.estId),id=aliases.get(raw)??raw,date=clean(r.inspectionDate)
  if(!/^[a-zA-Z0-9]{1,40}$/.test(id)||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||date>asOf){reject('invalidRecord');continue}
  const last=latest.get(id)
  if(!last||last.inspectionDate<date||last.inspectionDate===date&&clean(r.inspectionStatus)!=='Pass')latest.set(id,{...r,estId:id,oldEstId:id===raw?r.oldEstId:raw})
 }
 const ids=new Set(existing.map(p=>p.id.replace(/^toronto:/,'')))
 const branches=index(existing),map=index(osm),rows=[]
 const addresses=new Set(existing.map(p=>key(p.name)+'|'+key(p.address)))
 const cutoff=Date.parse(asOf)-365*86400000
 for(const r of [...latest.values()].sort((a,b)=>b.inspectionDate.localeCompare(a.inspectionDate)||a.estId.localeCompare(b.estId))){
  const id=clean(r.estId),legacy=clean(r.oldEstId)
  if(ids.has(id)||ids.has(legacy)){reject('knownId');continue}
  if(clean(r.inspectionStatus)!=='Pass'||Date.parse(r.inspectionDate)<cutoff){reject('inspection');continue}
  const p={id:'toronto:'+id,name:clean(r.estName),address:clean(r.address),lat:Number(r.latitude),lng:Number(r.longitude)}
  if(!key(p.name)||p.name.length>150||!number(p.address)||p.address.length>250||!/[a-z]/i.test(p.address)
    ||!(p.lat>=43.575&&p.lat<=43.86&&p.lng>=-79.65&&p.lng<=-79.11)){reject('invalidLocationOrName');continue}
  const matches=map.near(p)
  const match=matches.length===1?matches[0]:null
  if(!restaurant.test(p.name)&&!match){reject('notRestaurant');continue}
  const locationKey=key(p.name)+'|'+key(p.address)
  if(branches.near(p).length||addresses.has(locationKey)){reject('duplicate');continue}
  const hours=parseHours(match?.hours)
  const cuisines=cuisine(p.name,match)
  rows.push({...p,legacy_id:legacy||null,inspected:r.inspectionDate,inspection_status:'Pass',cuisines,
   osm:match?'https://www.openstreetmap.org/'+match.id:null,hours:hours??{},
   flags:[...(!hours?[match?.hours?'Check complex hours':'Hours unknown']:[]),...(!cuisines.length?['Cuisine unknown']:[]),
     ...(matches.length>1?['Ambiguous OSM match']:[]),...(!match?.cuisine && cuisines.length?['Cuisine inferred from name']:[])]})
  ids.add(id);if(legacy)ids.add(legacy)
  addresses.add(locationKey);branches.add(p)
 }
 return {rows,excluded,establishments:latest.size}
}
