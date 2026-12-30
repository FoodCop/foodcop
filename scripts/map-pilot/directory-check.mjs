import {createServer} from 'node:http'
import {once} from 'node:events'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import seed from './toronto.json' with { type:'json' }
import details from './details.json' with { type:'json' }

const migration=readFileSync('supabase/migrations/20261228010000_directory_details.sql','utf8')
assert.deepEqual(JSON.parse(migration.split('$details$')[1]),details)
const rows=seed.map(p=>({...p,id:'toronto:'+p.id,...details['toronto:'+p.id],photos:[],visible:true,source:'Toronto DineSafe'}))
assert.equal(rows.length,100)
for(const p of rows){
  assert.ok(p.cuisines.length)
  assert.equal(Object.keys(p.hours).length,p.hours_source?7:0)
}
// Local preview only. Supply the middleware with a test user via the mock Supabase API.
const user={id:'local-directory-fixture',is_anonymous:false}
const mock=createServer((req,res)=>{
 res.setHeader('Content-Type','application/json')
 res.end(JSON.stringify(req.url.startsWith('/auth/v1/user')?user:req.url.includes('is_app_admin')?true:{is_onboarded:true}))
})
mock.listen(54321,'127.0.0.1')
await once(mock,'listening')
const browser=await chromium.launch({channel:'chrome'})
try{
 const page=await browser.newPage({viewport:{width:390,height:844}})
 page.setDefaultTimeout(10000)
 const session={user,access_token:'local-fixture',refresh_token:'local-fixture',expires_at:Math.floor(Date.now()/1000)+3600}
 await page.context().addCookies([{name:'sb-127-auth-token',value:'base64-'+Buffer.from(JSON.stringify(session)).toString('base64url'),url:'http://127.0.0.1:3017'}])
 let business=false, contribution=null, claim=null
 const queue=[]
 const branch=rows[1]
 let admin=false, saved, uploads=0
 await page.route('http://127.0.0.1:54321/**',route=>{
   const req=route.request()
   const url=req.url()
   if(url.includes('stage_directory_import')){
     const {items}=req.postDataJSON()
     assert.ok(items.length<=100)
     queue.push(...items.map(payload=>({id:payload.id,payload})))
     return route.fulfill({json:{added:items.length,duplicates:0,invalid:0,skipped:0}})
   }
   if(url.includes('review_directory_import')){
     const {decision,ids}=req.postDataJSON()
     assert.equal(decision,'published')
     assert.deepEqual(ids,[queue[0].id])
     queue.shift()
     return route.fulfill({json:1})
   }
   if(url.includes('directory_imports'))return route.fulfill({
     headers:{'content-range':'0-24/'+queue.length,'access-control-expose-headers':'content-range'},json:queue.slice(0,25)
   })
   if(url.includes('directory_discovery'))return route.fulfill({json:[{...branch,review_count:contribution?.rating?1:0,rating:contribution?.rating}]})
   if(url.includes('is_business'))return route.fulfill({json:business})
   if(url.includes('directory_claims')){
     if(req.method()==='POST')claim={...req.postDataJSON(),id:'request',business_id:user.id,status:'pending'}
     return route.fulfill({json:claim?[claim]:[]})
   }
   if(url.includes('decide_directory_claim')){
     claim.status=req.postDataJSON().decision
     return route.fulfill({json:null})
   }
   if(url.includes('directory_contributions')){
     if(req.method()==='POST')contribution={...req.postDataJSON(),user_id:user.id,updated_at:'now'}
     return route.fulfill({json:contribution?[contribution]:[]})
   }
   if(req.url().includes('is_app_admin')) return route.fulfill({json:admin})
   if(req.method()==='GET' && url.includes('/object/sign/branch-photos/'))return route.fulfill({path:'public/images/recipes/1095810.jpg'})
   if(url.includes('/object/sign/branch-photos'))return route.fulfill({json:req.postDataJSON().paths.map(path=>({path,signedURL:'/object/sign/branch-photos/'+path}))})
   if(req.url().includes('/storage/')){
     if(req.method()==='POST') uploads++
     return route.fulfill({json:{Key:'test'}})
   }
   if(!req.url().includes('restaurant_directory')) return route.fulfill({json:[]})
   if(req.method()==='GET') return route.fulfill({json:rows})
   saved={id:'directory:test',updated_at:new Date().toISOString(),source:'FUZO admin',...req.postDataJSON()}
   return route.fulfill({json:[saved]})
 })
 await page.goto('http://127.0.0.1:3017/admin/restaurants',{timeout:60000,waitUntil:'domcontentloaded'})
 await page.getByText('Admins only').waitFor()
 admin=true
 await page.reload({waitUntil:'domcontentloaded'})
 await page.getByText(/100 of 100/).waitFor()
 await page.getByText('Toronto restaurant imports').click()
 await page.setInputFiles('[aria-label="Toronto review file"]','scripts/directory/toronto-review.json')
 await page.getByText('Stage for review').click()
 await page.getByText(/1500 staged/).waitFor({timeout:30000})
 assert.equal(queue.length,1500)
 await page.locator('article input[type=checkbox]').first().check()
 page.once('dialog',d=>d.accept())
 await page.getByText('Publish selected (1)').click()
 await page.getByText(/1 reviewed · published/).waitFor()
 assert.equal(queue.length,1499)
 await page.getByText('Toronto restaurant imports').click()
 console.log('Admin upload and approval passed')
 await page.getByRole('button',{name:'Add restaurant'}).click()
 for(const [name,value] of Object.entries({name:'Toronto Test',address:'123 Example Rd',lat:'43.65',lng:'-79.38',cuisines:'Thai, Noodles'}))
   await page.fill('[name='+name+']',value)
 await page.getByRole('switch').first().click()
 await page.fill('[name=source]','Owner confirmed')
 await page.setInputFiles('[name=photos]','public/images/recipes/1095810.jpg')
 await page.getByText('Save hidden').click()
 await page.getByText('Toronto Test').click()
 assert.equal(saved.visible,false)
 assert.equal(uploads,1)
 assert.equal(saved.photos.length,1)
 assert.equal(saved.hours.mon.closed,false)
 assert.equal(saved.hours.tue.closed,true)
 await page.getByText('Published in discovery').click()
 await page.getByText('Save and publish').click()
 await page.getByText('Toronto Test').waitFor()
 assert.equal(saved.visible,true)
 assert.deepEqual(saved.cuisines,['Thai','Noodles'])
 const scout='http://127.0.0.1:3017/scout?'+new URLSearchParams({name:branch.name,listing:branch.id,lat:branch.lat,lng:branch.lng})
 await page.goto(scout,{waitUntil:'domcontentloaded'})
 await page.locator('.scout-modal__tab').filter({hasText:'reviews'}).click({timeout:30000})
 await page.getByText('Write a review').click()
 await page.selectOption('[name=rating]','4')
 await page.fill('[name=body]','Fixture meal')
 await page.setInputFiles('[name=photos]','public/images/recipes/1095810.jpg')
 await page.getByText('Publish',{exact:true}).click()
 await page.getByText('Fixture meal').waitFor()
 assert.equal(contribution.rating,4)
 assert.equal(contribution.photos.length,1)
 await page.locator('.scout-modal__tab').filter({hasText:'photos'}).click()
 await page.locator('img[alt="Member photo"]').evaluate(img=>img.decode())
 business=true
 await page.reload({waitUntil:'domcontentloaded'})
 await page.getByText('Claim this restaurant').click({timeout:25000})
 await page.fill('[name=evidence]','Fixture branch representative')
 await page.getByText('Submit claim').click()
 await page.getByText('Ownership claim pending admin review').waitFor()
 await page.goto('http://127.0.0.1:3017/admin/restaurants',{waitUntil:'domcontentloaded'})
 await page.getByText('Ownership claims & community moderation').click()
 page.on('dialog',d=>d.accept())
 await page.getByText('Approve',{exact:true}).click()
 await page.getByText('Revoke',{exact:true}).waitFor()
 assert.equal(claim.status,'approved')
 const fixture=[
   {id:'toronto:near',name:'Near Pizza',cuisines:['Pizza'],lat:43.6502},
   {id:'toronto:match',name:'Match Sushi',cuisines:['Japanese'],lat:43.658},
   {id:'toronto:far',name:'Far Sushi',cuisines:['Japanese'],lat:44.2},
 ].map(p=>({...branch,...p,hours:{},lng:-79.38}))
 const history=[]
 await page.route('http://127.0.0.1:54321/**',route=>{
   const u=new URL(route.request().url())
   const table=u.pathname.split('/').pop()
   if(table==='user')return route.fulfill({json:user})
   if(table==='user_settings')return route.fulfill({json:[{discovery_radius_km:5,match_sensitivity:'Exact',use_activity_for_ml:false}]})
   if(table==='taste_profiles')return route.fulfill({json:[{cuisines:['Indian','Japanese']}]})
   if(table==='restaurant_trends')return route.fulfill({json:[{key:'toronto:near',momentum:1.5}]})
   if(table==='directory_discovery'){
     // Ensure a local match after 1,000 out-of-radius rows is still discoverable.
     const after=u.searchParams.get('id')
     if(after==='gt.page0999')return route.fulfill({json:fixture})
     const offset=after==='gt.page0499'?500:0
     return route.fulfill({json:Array.from({length:500},(_,i)=>({...fixture[2],id:'page'+String(i+offset).padStart(4,'0')}))})
   }
   if(['directory_contributions','restaurant_reviews'].includes(table)||u.searchParams.get('select')==='item_id,metadata')history.push(table)
   return route.fulfill({json:[]})
 })
 await page.route('**/api/youtube/**',r=>r.fulfill({json:{items:[]}}))
 await page.context().grantPermissions(['geolocation'])
 await page.context().setGeolocation({latitude:43.65,longitude:-79.38})
 for(const width of [390,1280]){
   await page.setViewportSize({width,height:844})
   await page.goto('http://127.0.0.1:3017/tako',{timeout:60000,waitUntil:'domcontentloaded'})
   const rail=page.locator('.fz-dash-rail').filter({hasText:/Recommended Restaurants|Trending Nearby/})
   const names=rail.locator('.fz-dash-card__title')
   await names.first().waitFor({timeout:20000})
   assert.deepEqual(await names.allTextContents(),['Match Sushi','Near Pizza'])
   await rail.getByRole('button',{name:'Trending nearby',exact:true}).click()
   assert.deepEqual(await names.allTextContents(),['Near Pizza'])
   await rail.getByRole('button',{name:'For you',exact:true}).click()
   assert.equal(await names.count(),2)
 }
 assert.deepEqual(history,[])
 console.log('Mobile and desktop ranking, radius, opt-out and trends passed')
 console.log('Community review, claim and admin approval passed')
 console.log('Seed parity, permissions UI, photo, hours, draft and publish passed')
}finally{mock.close();await browser.close()}
