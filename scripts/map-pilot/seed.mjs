import { writeFile } from 'node:fs/promises';

// Read only the public fields needed for a map. DineSafe has many rows per venue.
const url = 'https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/datastore_search?resource_id=75dbb3ff-8281-4f03-9de2-bd1214761302&fields=estId,estName,address,latitude,longitude&limit=5000'
const candidates = new Map()
for (let offset = 0; offset < 100000; offset += 5000) {
  const res = await fetch(url + '&offset=' + offset)
  if (!res.ok) throw Error('DineSafe returned ' + res.status)
  const { records } = (await res.json()).result
  for (const row of records) {
    const {estId:id, estName:name, address} = row
    const lat = Number(row.latitude), lng = Number(row.longitude)
    if (!id || !address || !/\b(restaurant|pizza|sushi|bistro|ramen|grill|trattoria|pizzeria|noodle|burger|pho|tacos|shawarma)\b/i.test(name)) continue
    if (lat < 43.63 || lat > 43.69 || lng < -79.46 || lng > -79.33 || !lat || !lng) continue
    candidates.set(lat+','+lng, {id,name,address:address.replace(/\bNone\b/g,'').replace(/\s+/g,' ').trim(),lat,lng})
  }
  if (offset + records.length >= 50000 || records.length < 5000) break
}
const sorted = [...candidates.values()].sort((a,b)=>a.lng-b.lng)
if (sorted.length < 100) throw Error('Found only '+sorted.length)
const sample = Array.from({length:100},(_,i)=>sorted[Math.floor(i*sorted.length/100)])
if (new Set(sample.map(p=>p.id)).size !== 100) throw Error('Duplicate venue')
await writeFile(new URL('toronto.json', import.meta.url), JSON.stringify(sample,null,2)+'\n')
console.log('Sampled 100 of', sorted.length)

