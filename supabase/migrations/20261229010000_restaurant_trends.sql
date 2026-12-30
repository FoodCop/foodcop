-- Anchor activity to first publication. Editing a review cannot renew its trend.
alter table public.directory_contributions add column created_at timestamptz;
-- The member-write trigger requires auth.uid() and replaces updated_at.
-- Backfill the legacy timestamp under an exclusive table lock in one atomic block.
do $backfill$
begin
  alter table public.directory_contributions disable trigger check_branch_content;
  update public.directory_contributions set created_at=updated_at;
  alter table public.directory_contributions enable trigger check_branch_content;
end
$backfill$;
alter table public.directory_contributions alter column created_at set default now(),
  alter column created_at set not null;
create index branch_recent on public.directory_contributions(created_at,listing_id);
create index restaurant_recent on public.restaurant_reviews(created_at,restaurant_id);

-- Only public positive reviews and standalone photo posts count. Never expose
-- individual activity, saved places or private preferences through this view.
create view public.restaurant_trends with (security_barrier=true) as
with activity as (
  select c.listing_id as key,c.user_id,c.created_at
  from public.directory_contributions c join public.restaurant_directory d on d.id=c.listing_id
  where d.visible and (c.rating>=4 or (c.rating is null and cardinality(c.photos)>0))
    and c.created_at between now()-interval '14 days' and now()
  union all
  select 'fuzo-rest-'||r.restaurant_id,r.user_id,r.created_at
  from public.restaurant_reviews r join public.restaurant_profiles p on p.user_id=r.restaurant_id
  where r.rating>=4 and public.is_business(r.restaurant_id)
    and r.created_at between now()-interval '14 days' and now()
), counts as (
  select key,
    count(distinct user_id) filter(where created_at>=now()-interval '7 days') recent,
    count(distinct user_id) filter(where created_at<now()-interval '7 days') previous
  from activity group by key
)
select key,round((ln(1+recent)*(recent-previous)/(recent+previous+2))::numeric,4) as momentum
from counts where recent>=3 and recent>previous;
revoke all on public.restaurant_trends from public,anon,authenticated;
grant select on public.restaurant_trends to anon,authenticated;
