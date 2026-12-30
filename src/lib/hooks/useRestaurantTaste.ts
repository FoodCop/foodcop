'use client';

import {useEffect,useState} from 'react';
import {createClient} from '@/lib/supabase/client';
import {DEFAULT_USER_SETTINGS,UserSettingsService,type UserSettings} from '@/lib/services/userSettingsService';
import {addHistory,emptyTaste,type DiscoveryTaste} from '@/lib/recommendation/restaurantRanking';

const fallback={...DEFAULT_USER_SETTINGS,useActivityForMl:false};
const neutral=emptyTaste();

async function loadTaste(userId?:string){
  const db=createClient();
  const taste=emptyTaste();
  if(!db)return {taste,settings:fallback};
  const [options,preferences,trends]=await Promise.all([
    userId?UserSettingsService.get():null,
    userId?db.from('taste_profiles').select('cuisines').eq('user_id',userId).maybeSingle():null,
    db.from('restaurant_trends').select('key,momentum').order('momentum',{ascending:false}).limit(1000),
  ]);
  const settings=options?.data??fallback;
  taste.preferences=preferences?.data?.cuisines??[];
  taste.trending=settings.prioritizeTrending;
  taste.sensitivity=settings.matchSensitivity;
  taste.gems=settings.showHiddenGems;
  for(const row of trends.data??[])taste.trends.set(row.key,Number(row.momentum));
  if(!userId || !settings.useActivityForMl)return {taste,settings};

  const [saves,posts,reviews,branches]=await Promise.all([
    db.from('saved_items').select('item_id,metadata').eq('user_id',userId).eq('item_type','restaurant')
      .order('created_at',{ascending:false}).limit(100),
    db.from('food_cards').select('tags').eq('user_id',userId).eq('status','PUBLISHED')
      .order('created_at',{ascending:false}).limit(100),
    db.from('restaurant_reviews').select('restaurant_id,rating').eq('user_id',userId)
      .order('created_at',{ascending:false}).limit(100),
    db.from('directory_contributions').select('listing_id,rating,restaurant_directory(cuisines)').eq('user_id',userId)
      .not('rating','is',null).order('updated_at',{ascending:false}).limit(100),
  ]);
  for(const save of saves.data??[]){
    taste.saved.add(save.item_id);
    addHistory(taste,[save.metadata?.cat],2);
  }
  for(const post of posts.data??[]){
    if(Array.isArray(post.tags?.cuisine))addHistory(taste,post.tags.cuisine,1);
  }
  for(const review of reviews.data??[])taste.ratings.set('fuzo-rest-'+review.restaurant_id,review.rating);
  for(const row of branches.data??[]){
    taste.ratings.set(row.listing_id,row.rating);
    const branch=Array.isArray(row.restaurant_directory)?row.restaurant_directory[0]:row.restaurant_directory;
    if(row.rating>=4 && Array.isArray(branch?.cuisines))addHistory(taste,branch.cuisines,3);
  }
  return {taste,settings};
}

type Result={userId?:string;taste:DiscoveryTaste;settings:UserSettings};
export function useRestaurantTaste(userId?:string,version=0){
  const [state,setState]=useState<Result>();
  useEffect(()=>{
    let live=true;
    loadTaste(userId).then(result=>{
      if(live)setState({...result,userId});
    }).catch(()=>{
      if(live)setState({userId,taste:neutral,settings:fallback});
    });
    return ()=>{live=false;};
  },[userId,version]);
  const current=state && state.userId===userId?state:undefined;
  return {taste:current?.taste??neutral,settings:current?.settings??fallback,ready:!!current};
}
