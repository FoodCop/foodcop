import {chromium} from 'playwright'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
try {
 const page=await browser.newPage()
 await page.context().grantPermissions(['geolocation'])
 await page.context().setGeolocation({latitude:43.66,longitude:-79.39})
 const google=[]
 page.on('request',r=>{if (/googleapis|maps.google/.test(r.url())) google.push(r.url())})
 page.on('pageerror',e=>console.log(e.message))
 page.on('requestfailed',r=>console.log(r.failure().errorText,r.url().slice(0,70)))
 await page.goto('http://127.0.0.1:4173')
 await page.waitForSelector('.row')
 assert.equal(await page.locator('.row').count(),100)
 await page.waitForSelector('#nearby:enabled',{timeout:15000})
 for (const width of [1280,390]) {
   await page.setViewportSize({width,height:844})
   await page.fill('#query','sushi')
   assert.ok(await page.locator('.row').count()<100)
   await page.locator('.row').first().click()
   await page.waitForSelector('.maplibregl-popup')
   assert.equal(await page.evaluate(()=>document.body.scrollWidth),width)
   await page.click('#local')
   await page.click('#gps')
   await page.getByText('Showing your location').waitFor({timeout:4000})
   await page.locator('.maplibregl-canvas').click({position:{x:80,y:112}})
   await page.getByText(/^Selected 43/).waitFor({timeout:4000})
   await page.click('#local')
   await page.waitForTimeout(1800)
   if (process.env.PILOT_PREVIEW) await page.screenshot({path:process.env.PILOT_PREVIEW+width+'.png'})
   console.log(width,await page.textContent('#status'))
 }
 assert.deepEqual(google,[])
 await page.click('#nearby')
 await page.waitForSelector('#nearby:enabled')
 console.log(await page.textContent('#status'))
} finally { await browser.close() }
