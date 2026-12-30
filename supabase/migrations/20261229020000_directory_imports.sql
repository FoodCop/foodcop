-- Admin-only staging, isolated from restaurant_directory and public discovery.
create table public.directory_imports(
  id text primary key check(id ~ '^toronto:[A-Za-z0-9]{1,40}$'),
  payload jsonb not null,
  status text not null default 'pending' check(status in ('pending','published','draft','rejected')),
  submitted_by uuid not null default auth.uid(),
  submitted_at timestamptz not null default clock_timestamp(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  reason text
);
alter table public.directory_imports enable row level security;
revoke all on public.directory_imports from public,anon,authenticated;
grant select on public.directory_imports to authenticated;
create policy imports_admin_read on public.directory_imports for select to authenticated using(public.is_app_admin());
create index directory_import_queue on public.directory_imports(status,submitted_at,id);

create function public.import_key(v text) returns text language sql immutable strict
 set search_path='' as $$ select regexp_replace(lower(v),'[^[:alnum:]]','','g') $$;
create index directory_normal_name on public.restaurant_directory(public.import_key(name));
create index import_normal_name on public.directory_imports(public.import_key(payload->>'name')) where status='pending';
create index import_legacy_id on public.directory_imports((payload->>'legacy_id'));

create function public.import_conflict(p jsonb) returns boolean language sql stable
set search_path='' as $$
  select exists(
    select 1 from public.restaurant_directory d where d.id in (p->>'id','toronto:'||(p->>'legacy_id'))
  ) or exists (
    select 1 from public.directory_imports i where i.id<>p->>'id'
    and (i.id='toronto:'||(p->>'legacy_id') or i.payload->>'legacy_id'=substring(p->>'id' from 9)
      or i.payload->>'legacy_id'=p->>'legacy_id')
  ) or exists(
    select 1 from (
      select address,lat,lng from public.restaurant_directory
       where public.import_key(name)=public.import_key(p->>'name')
      union all
      select payload->>'address',(payload->>'lat')::float8,(payload->>'lng')::float8
       from public.directory_imports where status='pending' and id<>p->>'id'
        and public.import_key(payload->>'name')=public.import_key(p->>'name')
    ) branch
    where public.import_key(address)=public.import_key(p->>'address') or
      (substring(lower(address) from '^[0-9]+[a-z]?')=substring(lower(p->>'address') from '^[0-9]+[a-z]?')
       and ((lat-(p->>'lat')::float8)*111000)^2+((lng-(p->>'lng')::float8)*80500)^2<=2500)
  )
$$;
revoke all on function public.import_conflict(jsonb) from public,anon,authenticated;

create function public.check_import_row(p jsonb) returns boolean language plpgsql stable set search_path='' as $$
declare h jsonb;
begin
 if (jsonb_typeof(p)='object' and p->>'id' ~ '^toronto:[A-Za-z0-9]{1,40}$'
    and (p->>'legacy_id' is null or p->>'legacy_id' ~ '^[0-9]{1,20}$')
    and jsonb_typeof(p->'name')='string' and length(trim(p->>'name')) between 1 and 150 and public.import_key(p->>'name')<>''
    and length(p->>'address')<=250 and p->>'address' ~ '^[0-9]+.*[A-Za-z]'
    and jsonb_typeof(p->'lat')='number' and jsonb_typeof(p->'lng')='number'
    and (p->>'lat')::float8 between 43.575 and 43.86 and (p->>'lng')::float8 between -79.65 and -79.11
    and p->>'inspection_status'='Pass' and p->>'inspected' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and (p->>'inspected')::date between current_date-365 and current_date
    and jsonb_typeof(p->'cuisines')='array' and jsonb_array_length(p->'cuisines')<=10
    and jsonb_typeof(p->'flags')='array' and jsonb_typeof(p->'hours')='object'
    and (p->>'osm' is null or p->>'osm' ~ '^https://www[.]openstreetmap[.]org/(node|way|relation)/[0-9]+$')
    and pg_column_size(p)<8192) is not true then return false; end if;
 if exists(select from jsonb_array_elements((p->'cuisines')||(p->'flags')) v
    where jsonb_typeof(v)<>'string' or length(trim(v#>>'{}')) not between 1 and 80) then return false; end if;
 if p->'hours'<>'{}'::jsonb then
   if p->>'osm' is null or not ((p->'hours') ?& array['mon','tue','wed','thu','fri','sat','sun'])
     or (select count(*) from jsonb_each(p->'hours'))<>7 then return false; end if;
   for h in select value from jsonb_each(p->'hours') loop
     if jsonb_typeof(h->'closed') is distinct from 'boolean' or
       coalesce(h->>'open','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or
       coalesce(h->>'close','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
   end loop;
 end if;
 return true;
exception when data_exception then return false;
end $$;
revoke all on function public.check_import_row(jsonb) from public,anon,authenticated;

create function public.stage_directory_import(items jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p jsonb; added int:=0; duplicates int:=0; invalid int:=0; skipped int:=0;
begin
 if auth.uid() is null or public.is_app_admin() is not true then raise exception 'Admins only'; end if;
 if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 100
   then raise exception 'Send 1 to 100 candidates'; end if;
 perform pg_advisory_xact_lock(9210491);
 for p in select value from jsonb_array_elements(items) loop
   if not public.check_import_row(p) then invalid:=invalid+1;
   elsif exists(select 1 from public.directory_imports where id=p->>'id') then skipped:=skipped+1;
   elsif public.import_conflict(p) then duplicates:=duplicates+1;
   else
     insert into public.directory_imports(id,payload) values(p->>'id',p);
     added:=added+1;
   end if;
 end loop;
 return jsonb_build_object('added',added,'duplicates',duplicates,'invalid',invalid,'skipped',skipped);
end $$;

create function public.review_directory_import(ids text[],decision text,note text default null) returns integer
language plpgsql security definer set search_path='' as $$
declare p jsonb; n int:=0;
begin
 if auth.uid() is null or public.is_app_admin() is not true then raise exception 'Admins only'; end if;
 if decision is null or decision not in ('published','draft','rejected') or
    coalesce(cardinality(ids),0) not between 1 and 25 then raise exception 'Invalid review selection'; end if;
 perform pg_advisory_xact_lock(9210491);
 if decision<>'rejected' then lock table public.restaurant_directory in share row exclusive mode; end if;
 for p in select payload from public.directory_imports where id=any(ids) and status='pending' for update loop
   if decision<>'rejected' then
     if not public.check_import_row(p) or public.import_conflict(p) then
       raise exception 'Recheck % at % for stale data or a duplicate',p->>'name',p->>'address';
     end if;
     insert into public.restaurant_directory(id,name,address,lat,lng,source,visible,cuisines,hours,hours_source)
     values(p->>'id',trim(p->>'name'),trim(p->>'address'),(p->>'lat')::float8,(p->>'lng')::float8,
       'Toronto DineSafe',decision='published',array(select jsonb_array_elements_text(p->'cuisines')),
       p->'hours',case when p->'hours'<>'{}'::jsonb then p->>'osm' end);
   end if;
   update public.directory_imports set status=decision,reviewed_at=clock_timestamp(),
     reviewed_by=auth.uid(),reason=left(trim(note),500) where id=p->>'id';
   n:=n+1;
 end loop;
 if n<>cardinality(ids) then raise exception 'Selection changed. Refresh the queue.'; end if;
 return n;
end $$;
revoke all on function public.stage_directory_import(jsonb),public.review_directory_import(text[],text,text) from public,anon;
grant execute on function public.stage_directory_import(jsonb),public.review_directory_import(text[],text,text) to authenticated;
