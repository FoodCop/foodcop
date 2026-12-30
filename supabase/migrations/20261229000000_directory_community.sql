-- Approval links a branch to an existing FUZO business. It never grants verification.
create table public.directory_claims (
 id uuid primary key default gen_random_uuid(),
 listing_id text not null references public.restaurant_directory(id) on delete cascade,
 business_id uuid not null default auth.uid() references public.users(id) on delete cascade,
 evidence text not null check(length(trim(evidence)) between 10 and 1200),
 status text not null default 'pending' check(status in ('pending','approved','rejected','revoked')),
 created_at timestamptz not null default now(),
 reviewed_at timestamptz,
 reviewed_by uuid references public.users(id) on delete set null
);
create unique index directory_single_owner on public.directory_claims(listing_id) where status='approved';
create unique index directory_single_request on public.directory_claims(listing_id,business_id) where status='pending';
alter table public.directory_claims enable row level security;
revoke all on public.directory_claims from public,anon,authenticated;
grant select,insert(listing_id,evidence) on public.directory_claims to authenticated;
create policy claim_read on public.directory_claims for select to authenticated
 using (business_id=auth.uid() or public.is_app_admin());
create policy claim_submit on public.directory_claims for insert to authenticated
 with check (business_id=auth.uid() and public.is_business(auth.uid())
   and not coalesce((auth.jwt()->>'is_anonymous')::boolean,false)
   and exists(select 1 from public.restaurant_directory d where d.id=listing_id and d.visible));

create function public.check_directory_claim() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.restaurant_directory where id=new.listing_id for update;
 if exists(select 1 from public.directory_claims where listing_id=new.listing_id and status='approved')
 then raise exception 'This branch already has an approved claim'; end if;
 return new;
end $$;
create trigger check_directory_claim before insert on public.directory_claims
 for each row execute function public.check_directory_claim();

create function public.decide_directory_claim(request_id uuid, decision text)
returns void language plpgsql security definer set search_path='' as $$
declare c public.directory_claims;
begin
 if auth.uid() is null or public.is_app_admin() is not true then raise exception 'Admins only'; end if;
 select * into strict c from public.directory_claims where id=request_id;
 perform 1 from public.restaurant_directory where id=c.listing_id for update;
 select * into strict c from public.directory_claims where id=request_id for update;
 if decision is null or not ((c.status='pending' and decision in ('approved','rejected'))
    or (c.status='approved' and decision='revoked')) then raise exception 'Invalid claim decision'; end if;
 if decision='approved' then
   if c.business_id=auth.uid() then raise exception 'Another admin must review this claim'; end if;
   if not exists (select 1 from public.restaurant_directory where id=c.listing_id and visible)
     or not exists (select 1 from public.restaurant_profiles where user_id=c.business_id)
     or public.is_business(c.business_id) is not true or public.business_is_verified(c.business_id) is not true
     then raise exception 'Publish the listing and verify the business profile before approval'; end if;
   update public.directory_claims set status='rejected',reviewed_by=auth.uid(),reviewed_at=now()
     where listing_id=c.listing_id and id<>c.id and status='pending';
 end if;
 update public.directory_claims set status=decision,reviewed_by=auth.uid(),reviewed_at=now() where id=request_id;
end $$;
revoke all on function public.decide_directory_claim(uuid,text) from public,anon;
grant execute on function public.decide_directory_claim(uuid,text) to authenticated;

-- Photo-only contributions have no rating and never enter the average.
create table public.directory_contributions (
 listing_id text not null references public.restaurant_directory(id) on delete cascade,
 user_id uuid not null default auth.uid() references public.users(id) on delete cascade,
 rating smallint check(rating between 1 and 5),
 body text not null default '' check(length(body)<=1500),
 photos text[] not null default '{}' check(cardinality(photos)<=4),
 updated_at timestamptz not null default now(),
 primary key(listing_id,user_id),
 check(rating is not null or (cardinality(photos)>0 and body=''))
);
alter table public.directory_contributions enable row level security;
revoke all on public.directory_contributions from public,anon,authenticated;
grant select on public.directory_contributions to authenticated,anon;
grant insert(listing_id,rating,body,photos),update(rating,body,photos),delete on public.directory_contributions to authenticated;
create policy branch_content_read on public.directory_contributions for select using (
 exists(select 1 from public.restaurant_directory d where d.id=listing_id and d.visible)
);
create policy branch_private_read on public.directory_contributions for select to authenticated
 using(user_id=auth.uid() or public.is_app_admin());
create policy branch_content_add on public.directory_contributions for insert to authenticated with check(user_id=auth.uid());
create policy branch_content_edit on public.directory_contributions for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy branch_content_remove on public.directory_contributions for delete to authenticated using(user_id=auth.uid() or public.is_app_admin());

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('branch-photos','branch-photos',false,5242880,array['image/jpeg','image/webp','image/png']);
create policy branch_photo_upload on storage.objects for insert to authenticated with check(
 bucket_id='branch-photos' and split_part(name,'/',1)=auth.uid()::text
 and not coalesce((auth.jwt()->>'is_anonymous')::boolean,false) and not public.is_business(auth.uid()));
create policy branch_photo_view on storage.objects for select using (
 bucket_id='branch-photos' and exists(select 1 from public.directory_contributions c where storage.objects.name=any(c.photos)));
create policy branch_private_photo on storage.objects for select to authenticated using (
 bucket_id='branch-photos' and (split_part(name,'/',1)=auth.uid()::text or public.is_app_admin()));
create policy branch_photo_remove on storage.objects for delete to authenticated using (
 bucket_id='branch-photos' and (split_part(name,'/',1)=auth.uid()::text or public.is_app_admin()));

create function public.check_branch_content() returns trigger language plpgsql security definer set search_path='' as $$
declare path text;
begin
 if auth.uid() is distinct from new.user_id or coalesce((auth.jwt()->>'is_anonymous')::boolean,false)
    or public.is_business(auth.uid()) or not exists(select 1 from public.restaurant_directory where id=new.listing_id and visible)
    or exists(select 1 from public.directory_claims where listing_id=new.listing_id and business_id=new.user_id and status='approved')
    then raise exception 'A member account and a published restaurant are required'; end if;
 foreach path in array new.photos loop
   if split_part(path,'/',1)<>new.user_id::text or not exists(
     select 1 from storage.objects where bucket_id='branch-photos' and name=path)
     then raise exception 'Invalid photo'; end if;
 end loop;
 new.updated_at:=clock_timestamp();
 return new;
end $$;
create trigger check_branch_content before insert or update on public.directory_contributions
 for each row execute function public.check_branch_content();

-- Explicit public projection. Claim evidence and reviewer identities remain private.
create view public.directory_discovery with (security_barrier=true) as
 select d.id,d.name,d.address,d.lat,d.lng,d.cuisines,d.hours,d.photos,d.visible,
   c.business_id as owner_id,stats.rating,stats.review_count
 from public.restaurant_directory d
 left join public.directory_claims c on c.listing_id=d.id and c.status='approved'
   and public.business_is_verified(c.business_id) and public.is_business(c.business_id)
 left join lateral (select round(avg(rating),1) rating,count(rating)::int review_count
   from public.directory_contributions where listing_id=d.id) stats on true
 where d.visible;
revoke all on public.directory_discovery from public,anon,authenticated;
grant select on public.directory_discovery to anon,authenticated;
