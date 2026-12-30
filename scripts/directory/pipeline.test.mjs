import test from 'node:test'
import assert from 'node:assert/strict'
import {prepare,parseHours} from './pipeline.mjs'

const p={estId:'100',oldEstId:'100',estName:'A Pizza',inspectionStatus:'Pass',inspectionDate:'2026-10-01',
 address:'123 West Ave None M5T 1A1',latitude:'43.65',longitude:'-79.37'}
const newer={...p,estId:'newId',inspectionDate:'2026-11-02'}
const osm={id:'node/55',name:'A Pizza',number:'123',lat:43.65,lng:-79.37,hours:'Mo-Fr 11:00-23:00; Sa-Su 11:00-01:00',cuisine:'italian'}
const run=(rows,seed=[],tags=[])=>prepare(rows,seed,tags,'2026-12-29').rows
test('current status wins across legacy IDs, including a closure on the same day',()=>{
 assert.equal(run([p,newer,newer]).length,1)
 assert.equal(run([p,{...newer,inspectionStatus:'Closed'},newer]).length,0)
 assert.equal(run([newer,p],[{id:'100',name:'Edited name'}]).length,0)
})
test('bad coordinates, stale inspections and missing addresses never reach review',()=>{
 for(const patch of [{latitude:NaN},{longitude:0},{address:'None'},{inspectionDate:'2023-01-01'},{inspectionDate:'2030-05-01'},{inspectionStatus:'Conditional Pass'}])
   assert.equal(run([{...p,...patch}]).length,0)
})
test('normalize punctuation and keep neighbouring distinct branches',()=>{
 const second={...p,estId:'200',oldEstId:null,estName:'A-Pizza!'}
 assert.equal(run([p,second]).length,1)
 assert.equal(run([p,{...second,address:'127 West Ave'}]).length,2)
})
test('enrich a unique name and location, never guess an ambiguous branch',()=>{
 const [row]=run([p],[],[osm])
 assert.equal(row.address,'123 West Ave M5T 1A1')
 assert.equal(row.hours.sat.close,'01:00')
 assert.deepEqual(row.cuisines,['Italian','Pizza'])
 for(const matches of [[osm,osm],[{...osm,number:'125'}],[{...osm,lat:43.72}],[{...osm,name:'B Pizza'}]])
   assert.deepEqual(run([p],[],matches)[0].hours,{})
})
test('only representable weekly schedules are accepted',()=>{
 assert.equal(parseHours('24/7').sun.open,'00:00')
 assert.equal(parseHours('Tu-Sa 11:00-24:00').mon.closed,true)
 for(const input of ['Mo 11:00-14:00,17:00-22:00','Mo 09:00-21:00; PH off','Mo 25:00-26:00','Mo 09:00-15:00; Mo 17:00-22:00'])
   assert.equal(parseHours(input),null)
})
