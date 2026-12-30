import test from 'node:test'
import assert from 'node:assert/strict'
import {buildRequest,queryProvider} from '../../src/lib/maps/geoProvider.ts'
import {addressSuggestions} from '../../src/lib/maps/geoClient.ts'

const point={lat:43.65,lng:-79.4}
test('validate geographic requests before quota use',()=>{
  assert.equal(buildRequest({action:'nearby',point}).searchParams.get('filter'),'circle:-79.4,43.65,1000')
  const page=buildRequest({action:'nearby',point,radius:5000,offset:20,name:'Sushi'}).searchParams
  assert.equal(page.get('filter'),'circle:-79.4,43.65,5000')
  assert.equal(page.get('offset'),'20')
  assert.equal(page.get('name'),'Sushi')
  assert.equal(buildRequest({action:'nearby',point,offset:-1}),null)
  assert.equal(buildRequest({action:'reverse',point}).searchParams.get('lon'),'-79.4')
  assert.equal(buildRequest({action:'geocode',text:'Toronto'}).searchParams.get('filter'),'countrycode:ca')
  assert.equal(buildRequest({action:'autocomplete',text:'a'}),null)
  assert.equal(buildRequest({action:'nearby',point:{lat:91,lng:0}}),null)
  assert.equal(buildRequest({action:'unknown'}),null)
})
test('flatten route geometry and preserve latitude order',async t=>{
  const request=buildRequest({action:'route',start:point,end:{lat:43.66,lng:-79.39},mode:'walk'})
  assert.equal(request.searchParams.get('waypoints'),'43.65,-79.4|43.66,-79.39')
  t.mock.method(globalThis,'fetch',async()=>Response.json({features:[{
    properties:{distance:1250,time:970,legs:[{steps:[{
      distance:1250,to_index:1,instruction:{text:'Turn left',type:'Left'}
    }]}]},
    geometry:{type:'MultiLineString',coordinates:[[[-79.4,43.65],[-79.39,43.66]]]}
  }]}))
  const data=await queryProvider(request,'fixture')
  assert.deepEqual(data.path[0],point)
  assert.equal(data.seconds,970)
  assert.deepEqual(data.steps,[{text:'Turn left',maneuver:'LEFT',meters:1250,end:{lat:43.66,lng:-79.39}}])
  assert.equal(request.searchParams.has('apiKey'),false)
})
test('namespace external IDs and reject failed requests',async t=>{
  const request=buildRequest({action:'nearby',point})
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({features:[{
    properties:{name:'Test',place_id:'xyz',lat:43.65,lon:-79.4}
  }]}))
  assert.equal((await queryProvider(request,'fixture'))[0].id,'geoapify:xyz')
  mock.mock.mockImplementation(async()=>new Response('',{status:429}))
  await assert.rejects(queryProvider(request,'fixture'))
})
test('only send the final autocomplete query',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    calls.push(JSON.parse(options.body).text)
    return Response.json([])
  })
  const input=addressSuggestions(()=>{},assert.fail)
  input.search('Tor')
  input.search('Toronto')
  await new Promise(resolve=>setTimeout(resolve,420))
  assert.deepEqual(calls,['Toronto'])
})

test('Canadian name search without GPS excludes out-of-country matches',async t=>{
  const url=buildRequest({action:'listing',text:'Cafe'})
  assert.equal(url.searchParams.get('name'),'Cafe')
  assert.match(url.searchParams.get('filter'),/^rect:/)
  assert.equal(buildRequest({action:'listing',text:'  '}),null)
  t.mock.method(globalThis,'fetch',async()=>Response.json({features:['ca','us'].map(country_code=>({
    properties:{name:'Cafe',lat:43.65,lon:-79.39,country_code,place_id:country_code}
  }))}))
  const rows=await queryProvider(url,'fixture')
  assert.deepEqual(rows.map(p=>p.id),['geoapify:ca'])
})

test('reverse geocoding returns a short dashboard label and a full numbered address',async t=>{
  const url=buildRequest({action:'reverse',point})
  t.mock.method(globalThis,'fetch',async()=>Response.json({features:[{properties:{
    lat:43.65,lon:-79.39,neighbourhood:'Downtown',city:'Toronto',formatted:'123 King St, Toronto'
  }}]}))
  const [hit]=await queryProvider(url,'fixture')
  assert.equal(hit.area,'Downtown, Toronto')
  assert.equal(hit.address,'123 King St, Toronto')
})
