import {stripTypeScriptTypes} from 'node:module'
import {buildRequest,queryProvider} from '../../src/lib/maps/geoProvider.ts'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'

const files = {
  '/': ['index.html','text/html'],
  '/pilot.js':['pilot.js','text/javascript'],
  '/toronto.json':['toronto.json','application/json'],
  '/logo.png':['../../public/images/brand/fuzo-logo.png','image/png'],
  '/map.js':['../../node_modules/maplibre-gl/dist/maplibre-gl.js','text/javascript'],
  '/map.css':['../../node_modules/maplibre-gl/dist/maplibre-gl.css','text/css']
}
const key = process.env.GEOAPIFY_API_KEY
let calls = 0
createServer(async(req,res)=>{
  const url = new URL(req.url,'http://127.0.0.1')
  try {
    if (url.pathname === '/nearby') {
      if (!key || req.headers.origin !== 'http://127.0.0.1:4173' || req.method !== 'POST')
        return res.writeHead(403).end('Local sample only. Geoapify is disabled.')
      const lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'))
      if (!(lat>43.55 && lat<43.9 && lng>-79.7 && lng< -79.1))
        return res.writeHead(400).end('Move the map back to Toronto.')
      if (++calls>20) return res.writeHead(429).end('Pilot search limit reached.')
      const data=await queryProvider(buildRequest({action:'nearby',point:{lat,lng}}),key)
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(data))
    }
    if (url.pathname==='/freeMap.js') {
      const source=await readFile(new URL('../../src/lib/maps/freeMap.ts',import.meta.url),'utf8')
      return res.writeHead(200,{'Content-Type':'text/javascript'}).end(stripTypeScriptTypes(source))
    }
    if (!Object.hasOwn(files,url.pathname)) return res.writeHead(404).end()
    const [path,type] = files[url.pathname]
    const body = await readFile(new URL(path,import.meta.url))
    res.writeHead(200,{'Content-Type':type}).end(body)
  } catch {res.writeHead(502).end('Unavailable. Try the Toronto sample.')}
}).listen(4173,'127.0.0.1',()=>console.log('http://127.0.0.1:4173'))

