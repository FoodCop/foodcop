const {PGlite}=require('@electric-sql/pglite')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const pack=require('./toronto-review.json')

;(async()=>{
 const db=new PGlite()
 const run=async (sql,args=[])=>(await db.query(sql,args)).rows
 const migrate=name=>db.exec(fs.readFileSync('supabase/migrations/'+name+'.sql','utf8'))
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;create schema storage;
 create table storage.buckets(id text,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text);
 create function auth.uid() returns uuid language sql as $$ select '00000000-0000-4000-8000-000000000001'::uuid $$;
 create function public.is_app_admin() returns boolean language sql as $$select current_setting('test.admin',true)='yes'$$;
 `)
 await migrate('20261228000000_restaurant_directory')
 await migrate('20261228010000_directory_details')
 await migrate('20261229020000_directory_imports')
 const stage=async items=>(await run('select stage_directory_import($1::jsonb) result',[JSON.stringify(items)]))[0].result
 const review=(ids,decision)=>run('select review_directory_import($1,$2)',[ids,decision])
 const visible=async()=>Number((await run('select count(*) from restaurant_directory where visible'))[0].count)
 await db.exec("set role anon")
 await assert.rejects(stage(pack.rows.slice(0,1)),/permission denied/)
 await assert.rejects(run('select * from directory_imports'),/permission denied/)
 await db.exec("set role authenticated;set test.admin='no'")
 await assert.rejects(stage(pack.rows.slice(0,1)),/Admins only/)
 await assert.rejects(review(['x'],'published'),/Admins only/)
 await db.exec("set test.admin='yes'")
 const p=pack.rows[0]
 const date=new Date().toISOString().slice(0,10)
 const sample={...p,id:'toronto:test',legacy_id:null,inspected:date}
 const bad=await stage([{...sample,lat:0},{...sample,inspection_status:'Closed'},{...sample,hours:{mon:{}}},{...sample,inspected:'2000-01-01'},{...sample,id:'toronto:9004920'}])
 assert.equal(bad.invalid,4)
 assert.equal(bad.duplicates,1)
 const before=await visible()
 assert.equal(before,99)
 const rows=pack.rows
 assert.ok(rows.length>1000)
 const totals={added:0,duplicates:0,invalid:0,skipped:0}
 for(let i=0;i<rows.length;i+=100){
   const r=await stage(rows.slice(i,i+100))
   for(const k of Object.keys(totals))totals[k]+=r[k]
 }
 console.log('Staging',totals)
 assert.equal(totals.invalid,0)
 assert.ok(totals.added>1000)
 assert.equal(await visible(),before)
 const ids=(await run("select id from directory_imports where status='pending' order by submitted_at")).map(p=>p.id)
 assert.equal((await stage([{...sample,name:p.name+'!'}])).duplicates,1)
 assert.equal((await stage(rows.slice(0,100))).added,0)
 await review([ids[0]],'rejected')
 await review([ids[1]],'draft')
 await assert.rejects(review([ids[0],ids[2]],'published'),/Selection changed/)
 assert.equal(await visible(),before)
 const {assess,matches,reviewBatches}=await import('../../src/lib/restaurant/importReview.ts')
 const ready=rows.filter(p=>matches(p,assess(p,pack.report.date).issues,'','','ready'))
 assert.ok(ready.length && ready.length<rows.length)
 console.log('No warnings',ready.length,'Needs attention',rows.length-ready.length)
 assert.equal(assess({...rows[0],inspected:'2000-01-01'},date).blocked,true)
 assert.ok(matches(rows[0],[],rows[0].address.toLowerCase(),rows[0].cuisines[0],'ready'))
 assert.ok(!matches(rows[0],[],'','missing cuisine','ready'))
 let confirmed=0
 const progress=n=>{confirmed=n}
 await assert.rejects(reviewBatches(ids,async batch=>{
   if(confirmed)throw Error('Interrupted')
   return batch.length
 },progress,()=>false),/Interrupted/)
 assert.equal(confirmed,25)
 confirmed=0
 assert.equal(await reviewBatches(ids,async batch=>batch.length,progress,()=>confirmed>0),25)
 assert.equal(await reviewBatches(ids.slice(2),async batch=>
   (await review(batch,'published'))[0].review_directory_import,progress,()=>false),ids.length-2)
 assert.equal(await visible(),before+ids.length-2)
 await run("update restaurant_directory set visible=false,name='Edited by admin' where id=$1",[ids[2]])
 for(let i=0;i<rows.length;i+=100)assert.equal((await stage(rows.slice(i,i+100))).added,0)
 assert.equal((await run("select name from restaurant_directory where id=$1",[ids[2]]))[0].name,'Edited by admin')
 await db.exec("set test.admin='no'")
 assert.equal((await run("select * from directory_imports")).length,0)
 assert.equal(await visible(),before+ids.length-3)
 console.log('Public after moderation in fixture',await visible())
 await db.close()
})().catch(e=>{console.error(e.message,e.detail,e.stack.slice(0,420));process.exitCode=1})
