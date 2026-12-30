import {readFile,writeFile} from 'node:fs/promises'
import {prepare} from './pipeline.mjs'

const read=async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'))
const [records,seed,osm]=await Promise.all([read('cache/dinesafe.json'),read('../map-pilot/toronto.json'),
 process.argv.includes('--no-osm')?[]:read('cache/osm.json')])
const date=new Date().toISOString().slice(0,10)
const {rows,excluded,establishments}=prepare(records,seed,osm,date)
const limit=Number(process.argv.find(s=>s.startsWith('--limit='))?.slice(8)??1500)
if(!Number.isSafeInteger(limit)||limit<1||limit>10000)throw Error('Use --limit=1 through --limit=10000')
const hasHours=p=>Object.keys(p.hours).length>0
// Preserve source order (newest inspection first) within each quality tier.
// Missing OSM coverage alone must not exclude entire neighbourhoods.
const quality=p=>Number(hasHours(p))*2+Number(!!p.cuisines.length)
const selected=rows.sort((a,b)=>quality(b)-quality(a)).slice(0,limit)
if(!selected.length)throw Error('No candidates. Check the input schema and dates.')
const report={date,records:records.length,establishments,excluded,eligible:rows.length,
 selected:selected.length,withCuisines:selected.filter(p=>p.cuisines.length).length,
 osmMatches:selected.filter(p=>p.osm).length,withHours:selected.filter(hasHours).length}
const pack={format:'fuzo-toronto-1',attribution:'Contains information licensed under the Open Government Licence – Toronto. © OpenStreetMap contributors, ODbL https://www.openstreetmap.org/copyright',report,rows:selected}
await writeFile(new URL('toronto-review.json',import.meta.url),JSON.stringify(pack,null,1)+'\n')
console.log(report)
