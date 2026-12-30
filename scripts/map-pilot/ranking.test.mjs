import test from 'node:test'
import assert from 'node:assert/strict'
import {rankRestaurant,emptyTaste,compareDiscovery,addHistory} from '../../src/lib/recommendation/restaurantRanking.ts'

const place={id:'toronto:test',cuisines:['Sushi'],rating:null,reviews:0,distanceMeters:500}
const rank=(taste,change={})=>rankRestaurant({...place,...change},taste)

test('cold start is deterministic, closer first and unknown hours stay neutral',()=>{
 const t=emptyTaste()
 assert.deepEqual(rank(t),rank(t))
 assert.ok(rank(t).score>rank(t,{distanceMeters:2000}).score)
 assert.ok(rank(t,{open:true}).score>rank(t).score)
 assert.ok(rank(t,{open:false}).score<rank(t).score)
 assert.equal(rank(t).matchesTaste,false)
})
test('all chosen cuisines, related tags and sensitivity affect scores',()=>{
 const t=emptyTaste()
 t.preferences=['Thai','Japanese']
 assert.ok(rank(t).matchesTaste)
 assert.ok(rank(t,{cuisines:['Thai']}).matchesTaste)
 assert.equal(rank(t,{cuisines:['Thai-inspired']}).matchesTaste,false)
 assert.ok(rank({...t,sensitivity:'Exact'}).score>rank({...t,sensitivity:'Broad'}).score)
})
test('activity personalizes and low ratings penalize repeat suggestions',()=>{
 const t=emptyTaste()
 addHistory(t,['Sushi · Unverified'],3)
 assert.ok(rank(t).matchesTaste)
 const base=rank(t).score
 t.saved.add(place.id)
 assert.ok(rank(t).score>base)
 t.ratings.set(place.id,1)
 assert.ok(rank(t).score<base)
 assert.equal(rank(t).matchesTaste,false)
})
test('confidence, gems and optional trend emphasis',()=>{
 const t=emptyTaste()
 const rating={rating:4.7,reviews:6}
 assert.ok(rank(t,rating).score>rank({...t,gems:false},rating).score)
 assert.ok(rank(t,{rating:4.7,reviews:80}).score>rank(t,{rating:5,reviews:1}).score)
 t.trends.set(place.id,1)
 assert.ok(rank({...t,trending:true}).score>rank(t).score)
})
test('supplemental places never outrank FUZO by default and ties are stable',()=>{
 const rows=['geoapify:x','toronto:z','toronto:a'].map(id=>({id,score:id==='geoapify:x'?100:10,distanceMeters:50}))
 assert.deepEqual(rows.sort(compareDiscovery).map(p=>p.id),['toronto:a','toronto:z','geoapify:x'])
})
