import {chromium} from 'playwright'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
try {
 const page=await browser.newPage()
 page.setDefaultTimeout(8000)
 await page.context().grantPermissions(['geolocation'])
 await page.context().setGeolocation({latitude:43.6532,longitude:-79.3832})
 let searches=0
 let nearby=false
 await page.route('**/api/geo',r=>{
   searches++
   const query=r.request().postDataJSON()
   if (nearby && query.action==='nearby') return r.fulfill({json:[{
     id:'geoapify:fixture',name:'Fixture Cafe',address:'Test street',...query.point
   }]})
   if (query.action==='route') return r.fulfill({json:{
     path:[query.start,query.end],meters:1600,seconds:420,
     steps:[{text:'Fixture instruction',maneuver:'STRAIGHT',meters:1600,end:query.end}]
   }})
   return r.fulfill({status:503,json:{error:'unavailable'}})
 })
 const failures=[]
 page.on('request',r=>{
   if (/maps\.googleapis|maps\.gstatic|\/api\/(places|directions)/.test(r.url())) failures.push(r.url().split('?')[0])
 })
 page.on('pageerror',e=>failures.push(e.message.slice(0,150)))
 await page.route('http://127.0.0.1:54321/**',r=>r.fulfill({json:[]}))
 await page.route('**/rest/v1/directory_discovery**',r=>r.fulfill({status:404,json:{code:'PGRST205'}}))
 await page.route('**/rest/v1/restaurant_directory**',r=>r.fulfill({status:404,json:{code:'PGRST205'}}))
 await page.goto('http://127.0.0.1:3017/scout',{timeout:100000,waitUntil:'domcontentloaded'})
 for (const width of [1280,390]) {
   await page.setViewportSize({width,height:844})
   await page.waitForSelector('.fz-mpin__pill',{timeout:25000}).catch(async e=>{
     console.log(failures.slice(0,3),(await page.locator('body').innerText()).slice(0,420))
     throw e
   })
   await page.waitForTimeout(1500)
   if (process.env.PILOT_PREVIEW) await page.screenshot({path:process.env.PILOT_PREVIEW+width+'.png'})
   console.log(width,await page.locator('.fz-mpin__pill').count())
   await page.click('.scout-search-area')
   await page.getByText(/Nearby search unavailable/).waitFor()
   const before=searches
   await page.fill('.scout-search__input','sushi')
   await page.waitForTimeout(600)
   assert.equal(searches,before)
   await page.locator('.scout-suggestions__item').first().click({timeout:4000})
   await page.waitForSelector('.scout-modal__section-title, .scout-modal__hero, .scout-modal',{timeout:5000})
   await page.click('.scout-modal__action--primary')
   await page.waitForSelector('.scout-dir__time')
   await page.click('.scout-dir__along')
   await page.waitForSelector('.scout-dir__spot')
   await page.click('.scout-dir__close:visible')
   await page.click('.scout-fab--pin')
   await page.waitForSelector('.fz-mpin__pill',{state:'detached'})
   await page.waitForTimeout(450)
   assert.equal(await page.evaluate(x=>document.elementFromPoint(x,365)?.className,width-82),'maplibregl-canvas')
   await page.mouse.click(width-82,365)
   await page.waitForSelector('.scout-wizard__header')
   await page.click('.scout-wizard__close')
   if (width===1280) await page.reload({waitUntil:'domcontentloaded'})
 }
 nearby=true
 await page.click('.scout-search__clear')
 await page.click('.scout-search-area')
 await page.fill('.scout-search__input','Fixture Cafe')
 await page.locator('.scout-suggestions__item').filter({hasText:'Fixture Cafe'}).click()
 await page.waitForSelector('.scout-modal__action--primary')
 const venue={id:'toronto:test',name:'Directory Cafe',cuisines:['Thai'],photos:[],hours:{},address:'123 Test Street',lat:43.65,lng:-79.38}
 await page.route('**/rest/v1/directory_discovery**',async r=>{
   await new Promise(resolve=>setTimeout(resolve,350))
   await r.fulfill({json:[venue]})
 })
 await page.goto('http://127.0.0.1:3017/scout?'+new URLSearchParams({listing:venue.id,lat:venue.lat,lng:venue.lng,name:venue.name}),{waitUntil:'domcontentloaded'})
 await page.getByText(venue.address,{exact:true}).first().waitFor()
 await page.getByText(/Thai · Unverified · Illustrative photo/).first().waitFor()
 assert.deepEqual(failures,[])
} finally { await browser.close() }
