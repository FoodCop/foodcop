import type { Venue } from '@/lib/maps/geoProvider';
import type { Point } from '@/lib/maps/freeMap';
import { getDistance } from '@/lib/scout/geometryUtils';
import { createClient } from '@/lib/supabase/client';

import { DAY_LABELS, WEEK_ORDER, formatDay, getOpenStatus, hasAnyHours, type WeeklyHours } from '@/lib/restaurant/hours';

export type DirectoryEntry = Venue & {
  owner_id?:string|null;
  rating?:number|null;
  review_count?:number;
  cuisines:string[];
  photos:string[];
  hours:WeeklyHours;
  hours_source:string|null;
};

export function directoryImage(p: DirectoryEntry) {
  if (p.photos.length) return p.photos[0];
  const tags=p.cuisines.join(' ');
  if (/pizza/i.test(tags)) return '/images/recipes/1095810.jpg';
  if (/sushi/i.test(tags)) return '/v6/sushi.png';
  if (/ramen|pho/i.test(tags)) return '/v6/ramen.png';
  if (/mexican|latin/i.test(tags)) return '/v6/food-card3.png';
  if (/shawarma|lebanese/i.test(tags)) return '/images/recipes/1096057.jpg';
  if (/italian/i.test(tags)) return '/generated-images/ChIJJ4ldDwwZ2jER36nRVAyIXc8_v2.png';
  if (/grill|bbq|pub|burger/i.test(tags)) return '/generated-images/ChIJcQq1s_-e4jARN4ySRHpTidY_v2.png';
  if (/chinese|korean|thai/i.test(tags)) return '/generated-images/ChIJ1UDNdACPGGAR2bL-UhQk9O0_v2.png';
  return '/v6/food-card2.png';
}

export function directoryHours(hours:WeeklyHours) {
  if (!hasAnyHours(hours)) return undefined;
  return {
    open_now:getOpenStatus(hours,'America/Toronto')?.isOpen,
    weekday_text:WEEK_ORDER.map(day=>DAY_LABELS[day]+': '+formatDay(hours[day])),
  };
}

export function normalized(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/['’]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

type Location = Point & {name?: string | null; address?: string | null; cuisines?:string[]};

export function matchesQuery(place: Location, query: string) {
  return normalized([place.name,place.address,...(place.cuisines??[])].join(' ')).includes(normalized(query));
}

export function sameRestaurant(a: Location, b: Location) {
  if (!a.name || !b.name || getDistance(a,b)>50) return false;
  const street = (p: Location) => p.address?.trim().match(/^\d+\b/)?.[0];
  if (street(a) && street(b) && street(a)!==street(b)) return false;
  const key = (name:string) => normalized(name).replaceAll(' ','');
  return !!key(a.name) && key(a.name)===key(b.name);
}

// Limit distance comparisons to branches sharing a normalized name.
export function branchIndex(){
  const groups=new Map<string,Location[]>();
  return (p:Location)=>{
    const name=normalized(p.name??'').replaceAll(' ','');
    const bucket=groups.get(name)??[];
    if(bucket.some(other=>sameRestaurant(other,p)))return true;
    bucket.push(p);
    groups.set(name,bucket);
    return false;
  };
}

async function withSeedDetails(rows:Venue[]):Promise<DirectoryEntry[]> {
  const details:Record<string,Pick<DirectoryEntry,'hours'|'hours_source'|'cuisines'>> =
    (await import('../../../scripts/map-pilot/details.json')).default;
  // Mirror the reported closure only until the admin-managed migration is applied.
  return rows.filter(p=>p.id!=='toronto:9004920').map(p=>({
    ...p,photos:[],...(details[p.id] ?? {cuisines:[],hours:{},hours_source:null}),
  }));
}

// A successful empty result must stay empty, including after moderation.
export async function directoryPlaces(point: Point|null, radius: number, name=''): Promise<DirectoryEntry[]> {
  if (!point && !normalized(name)) return [];
  const db = createClient();
  let rows: DirectoryEntry[] | undefined;
  if (db) {
    const fetchRows=async(table:string)=>{
      const all:DirectoryEntry[]=[];
      for(;;){
        let query=db.from(table).select('*').eq('visible',true);
        if(point){
          const dy=radius/110000;
          const dx=dy/Math.cos(point.lat*Math.PI/180);
          query=query.gte('lat',point.lat-dy).lte('lat',point.lat+dy)
            .gte('lng',point.lng-dx).lte('lng',point.lng+dx);
        }
        if(all.length)query=query.gt('id',all[all.length-1].id);
        const {data,error}=await query.order('id').limit(500);
        if(error)return {data:null,error};
        all.push(...data);
        if(data.length<500)return {data:all,error:null};
      }
    };
    const result=await fetchRows('directory_discovery');
    const {data,error}=result.error && ['PGRST205','42P01'].includes(result.error.code)
      ? await fetchRows('restaurant_directory') : result;
    if (!error && (!data?.length || 'cuisines' in data[0])) rows = data ?? [];
    else if(!error) rows=await withSeedDetails(data??[]);
    else if (!['PGRST205','42P01'].includes(error.code)) {
      // Local preview can run without a Supabase daemon.
      if (process.env.NODE_ENV !== 'development' || error.code) return [];
    }
  }
  if (!rows) {
    const seed = await import('../../../scripts/map-pilot/toronto.json');
    rows = await withSeedDetails(seed.default.map(p=>({...p,id:'toronto:'+p.id})));
  }
  const hits = rows.filter(p=>matchesQuery(p,name) && (!point || getDistance(point,p)<=radius));
  return point ? hits.sort((a,b)=>getDistance(point,a)-getDistance(point,b)) : hits;
}
