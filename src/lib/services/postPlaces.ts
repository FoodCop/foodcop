import { directoryPlaces, sameRestaurant } from './restaurantDirectory';
import type { Point } from '@/lib/maps/freeMap';
import { getDistance } from '@/lib/scout/geometryUtils';
import { createClient } from '@/lib/supabase/client';
import { CommunityPlacesService, namesMatch } from './communityPlacesService';
import { RestaurantService } from './restaurantService';
import { searchListings } from './placesService';
import type { PostPlace } from './postService';

// Name-only searches must work when a person has denied GPS access.
async function byName(name:string):Promise<PostPlace[]> {
  const db = createClient();
  if (!db || !name.trim()) return [];
  const pattern = '%'+name.trim().replace(/[%_]/g,'')+'%';
  const [accounts,community] = await Promise.all([
    db.from('users').select('id,display_name').eq('profile_type','business').ilike('display_name',pattern).limit(15),
    db.from('community_places').select('id,name,address,lat,lng').neq('status','removed').ilike('name',pattern).limit(10),
  ]);
  const names = new Map((accounts.data ?? []).map(row=>[row.id,String(row.display_name)]));
  const {data} = names.size ? await db.from('restaurant_profiles').select('user_id,address,lat,lng')
    .in('user_id',[...names.keys()]).not('lat','is',null).not('lng','is',null) : {data:[]};
  return [
    ...(data ?? []).map(p=>({restaurantId:p.user_id,name:names.get(p.user_id),lat:p.lat,lng:p.lng,address:p.address})),
    ...(community.data ?? []).map(p=>({communityPlaceId:p.id,name:p.name,lat:p.lat,lng:p.lng,address:p.address})),
  ];
}

async function localPlaces(point:Point | null, radius:number, name:string):Promise<PostPlace[]> {
  if (!point) return byName(name);
  const [business,community] = await Promise.all([
    RestaurantService.listInArea(point,radius), CommunityPlacesService.listInArea(point,radius),
  ]);
  const places = [
    ...(business.data ?? []).flatMap(p=>p.lat == null || p.lng == null ? [] : [{
      restaurantId:p.restaurantId, name:p.name, address:p.address, lat:p.lat,lng:p.lng,
    }]),
    ...community.map(p=>({communityPlaceId:p.id,name:p.name,address:p.address,lat:p.lat,lng:p.lng})),
  ];
  return places.filter(p=>getDistance(point,p)<=radius && (!name || namesMatch(name,p.name) ||
    p.name.toLowerCase().includes(name.toLowerCase()))).sort((a,b)=>getDistance(point,a)-getDistance(point,b));
}

export async function searchPostPlaces(point:Point | null,radius:number,name='') {
  const [local,directory] = await Promise.all([
    localPlaces(point,radius,name).catch(()=>[]),directoryPlaces(point,radius,name),
  ]);
  const places:PostPlace[] = [];
  for (const p of [...local,...directory.map(({id,...p})=>({...p,listed:true,directoryId:id}))]) {
    if (!places.some(other=>sameRestaurant(other,p))) places.push(p);
  }
  if (places.length) return {places:places.slice(0,8),error:undefined};
  const external = await searchListings(point,radius,name);
  for (const hit of external.places) {
    if (places.some(p=>namesMatch(p.name || '',hit.name) && getDistance(p,hit)<50)) continue;
    places.push({listed:true,name:hit.name,address:hit.address,lat:hit.lat,lng:hit.lng});
  }
  return {places:places.slice(0,8),error:places.length ? undefined : external.error};
}
