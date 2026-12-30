const {PGlite}=require('@electric-sql/pglite')
const assert=require('node:assert/strict')
;(async()=>{
const db=new PGlite()
await db.exec('create role anon; create role authenticated; create role service_role;')
await db.exec(require('fs').readFileSync('supabase/migrations/20261228000000_restaurant_directory.sql','utf8'))
await db.exec(`create schema storage;create table storage.buckets(id text,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(bucket_id text);
create function public.is_app_admin() returns boolean language sql as $$ select current_setting('test.admin',true)='yes' $$;`)
await db.exec(require('fs').readFileSync('supabase/migrations/20261228010000_directory_details.sql','utf8'))
const ids=[1,2,3,4].map(n=>'00000000-0000-4000-8000-00000000000'+n)
const [biz,admin,member,other]=ids
await db.exec(`
create schema auth;
create function auth.uid() returns uuid language sql as $$select current_setting('test.uid',true)::uuid$$;
create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
create table public.users(id uuid primary key);
create table public.restaurant_profiles(user_id uuid);
insert into public.users values ${ids.map(i=>"('"+i+"')").join(',')};
insert into public.restaurant_profiles values ('${biz}');
create function public.is_business(uuid) returns boolean language sql as $$select $1='${biz}'::uuid$$;
create function public.business_is_verified(uuid) returns boolean language sql as $$select current_setting('test.verified',true)='yes'$$;
revoke execute on function public.is_app_admin() from public;
grant execute on function public.is_app_admin() to authenticated;
alter table storage.objects add column name text;
alter table storage.objects enable row level security;
grant usage on schema auth,storage to authenticated,anon;
grant select,insert,delete on storage.objects to authenticated;
grant select on storage.objects to anon;
`)
await db.exec(require('fs').readFileSync('supabase/migrations/20261229000000_directory_community.sql','utf8'))
const q=async sql=>(await db.query(sql)).rows
const as=async id=>db.exec("set role authenticated;set test.uid='"+id+"';set test.admin='"+(id===admin?'yes':'no')+"'")
const branch=(await q("select id from directory_discovery limit 1"))[0].id
const feed='select * from directory_contributions'
const claim="insert into directory_claims(listing_id,evidence) values ('"+branch+"','official contact here') returning id"
await as(member)
await assert.rejects(q(claim),/row-level/)
await assert.rejects(q("insert into directory_contributions(listing_id,rating) values ('"+branch+"',6)"))
await q("insert into storage.objects values ('branch-photos','"+member+"/test.jpg')")
await q("insert into directory_contributions(listing_id,photos) values ('"+branch+"',array['"+member+"/test.jpg'])")
await as(other)
await assert.rejects(q("insert into directory_contributions(listing_id,photos) values ('"+branch+"',array['"+member+"/test.jpg'])"),/Invalid photo/)
await q("insert into directory_contributions(listing_id,rating) values ('"+branch+"',4)")
assert.equal((await q("update directory_contributions set rating=1 where user_id='"+member+"' returning *")).length,0)
await as(biz)
await assert.rejects(q("insert into directory_contributions(listing_id,rating) values ('"+branch+"',5)"))
const request=(await q(claim))[0].id
await assert.rejects(q(claim),/duplicate key/)
const decide=status=>q("select decide_directory_claim('"+request+"','"+status+"')")
await assert.rejects(decide('approved'),/Admins only/)
await as(member)
assert.equal((await q('select * from directory_claims')).length,0)
await as(admin)
await assert.rejects(decide('approved'),/verify/)
await db.exec("set test.verified='yes'")
await decide('approved')
const info=async()=>(await q("select * from directory_discovery where id='"+branch+"'"))[0]
await db.exec("set role anon")
assert.equal((await info()).owner_id,biz)
assert.equal((await info()).review_count,1)
assert.equal(Number((await info()).rating),4)
assert.equal((await q(feed)).length,2)
assert.equal((await q("select * from storage.objects")).length,1)
await db.exec("set test.verified='no'")
assert.equal((await info()).owner_id,null)
await as(admin)
await decide('revoked')
await db.exec("set test.verified='yes'")
assert.equal((await info()).owner_id,null)
await q("update restaurant_directory set visible=false where id='"+branch+"'")
await db.exec('set role anon')
assert.equal(await info(),undefined)
assert.equal((await q(feed)).length,0)
assert.equal((await q('select * from storage.objects')).length,0)
await as(admin)
await q("update restaurant_directory set visible=true where id='"+branch+"'")
await as(other)
assert.equal((await q("update directory_contributions set rating=5 where listing_id='"+branch+"' returning *")).length,1)
assert.equal(Number((await info()).rating),5)
assert.equal((await q("delete from directory_contributions returning user_id")).length,1)
await as(admin)
await q("delete from directory_contributions")
await db.exec("set role anon")
assert.equal((await q("select * from storage.objects")).length,0)
console.log('Claims, approval, revocation, verification, ratings, member isolation, storage and moderation passed')
await as(member)
await q("insert into directory_contributions(listing_id,rating) values ('"+branch+"',5)")
await db.exec('reset role;create table public.restaurant_reviews(restaurant_id uuid,user_id uuid,rating int,created_at timestamptz)')
await db.exec(require('fs').readFileSync('supabase/migrations/20261229010000_restaurant_trends.sql','utf8'))
const trends=()=>q("select key,momentum from restaurant_trends order by key")
assert.equal((await q("select created_at=updated_at as preserved from directory_contributions"))[0].preserved,true)
await as(biz)
await assert.rejects(q("insert into directory_contributions(listing_id,rating) values ('"+branch+"',5)"))
for(const id of [other,admin]){
 await as(id)
 await q("insert into directory_contributions(listing_id,rating) values ('"+branch+"',"+(id===admin?1:5)+")")
}
assert.equal((await trends()).length,0)
await q("update directory_contributions set rating=4 where listing_id='"+branch+"' and user_id='"+admin+"'")
await db.exec("set role anon")
assert.equal((await trends())[0].key,branch)
await db.exec("reset role;update restaurant_directory set visible=false where id='"+branch+"'")
assert.equal((await trends()).length,0)
await db.exec("insert into restaurant_reviews select '"+biz+"',gen_random_uuid(),5,now() from generate_series(1,3)")
assert.equal((await trends())[0].key,'fuzo-rest-'+biz)
await db.exec("insert into restaurant_reviews select '"+biz+"',gen_random_uuid(),5,now()-interval '8 days' from generate_series(1,3)")
assert.equal((await trends()).length,0)
console.log('Trend threshold, positive ratings, public visibility and week-over-week growth passed')
await db.close()
})().catch(e=>{console.log(e.message,e.stack.slice(0,300));process.exitCode=1})
