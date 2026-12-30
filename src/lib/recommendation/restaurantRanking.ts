import type { MatchSensitivity } from '../services/userSettingsService';

export type DiscoveryTaste = {
  preferences:string[];
  history:Map<string,number>;
  ratings:Map<string,number>;
  saved:Set<string>;
  trends:Map<string,number>;
  sensitivity:MatchSensitivity;
  trending:boolean;
  gems:boolean;
};

export function emptyTaste():DiscoveryTaste {
  return {preferences:[],history:new Map(),ratings:new Map(),saved:new Set(),trends:new Map(),
    sensitivity:'Balanced',trending:false,gems:true};
}

const families=new Map(Object.entries({
  sushi:'japanese', ramen:'japanese', pizza:'italian', pasta:'italian', tacos:'mexican',
  pho:'vietnamese', shawarma:'middle eastern', lebanese:'middle eastern', persian:'middle eastern',
  jamaican:'caribbean', burgers:'american', burger:'american', hakka:'chinese',
}));

function tags(values:string[]){
  return values.filter(v=>typeof v==='string').flatMap(v=>v.split(/[·,;/]/))
    .map(v=>v.trim().toLowerCase().replace(/[-_]/g,' '))
    .filter(v=>v && !['restaurant','unverified','community pin','custom','other'].includes(v));
}

export function addHistory(taste:DiscoveryTaste,values:string[],weight:number){
  for(const tag of new Set(tags(values))){
    taste.history.set(tag,(taste.history.get(tag)??0)+weight);
  }
}

type Candidate={
  id:string; cuisines:string[]; distanceMeters:number; rating:number|null; reviews:number;
  open?:boolean;
};

export function rankRestaurant(p:Candidate,taste:DiscoveryTaste){
  const cuisines=tags(p.cuisines);
  const direct=tags(taste.preferences);
  const related=(a:string,b:string)=>(families.get(a)??a)===(families.get(b)??b);
  let affinity=0;
  for(const cuisine of cuisines){
    if(direct.includes(cuisine)) affinity=1;
    else if(direct.some(tag=>related(tag,cuisine))) affinity=Math.max(affinity,0.83);
    for(const [tag,count] of taste.history){
      if(related(tag,cuisine)) affinity=Math.max(affinity,0.76*count/(count+2));
    }
  }
  const personal=taste.ratings.get(p.id);
  const saved=taste.saved.has(p.id);
  const momentum=taste.trends.get(p.id)??0;
  const distance=1/(1+Math.max(0,p.distanceMeters)/2500);
  // Shrink sparse ratings toward a neutral prior. This never changes displayed stars.
  const count=p.rating ? Math.max(0,p.reviews):0;
  const quality=((p.rating??0)*count+3.5*5)/(count+5);
  const tasteWeight={Broad:15,Balanced:30,Exact:46}[taste.sensitivity];
  const signal=direct.length>0 || taste.history.size>0;
  const score=37+distance*30+(quality-3.5)*12+
    (signal?(affinity-0.35)*tasteWeight:0)+
    (p.open===true?5:p.open===false?-9:0)+
    (saved?6:0)+(personal!=null?(personal-3)*(personal<3?20:5):0)+
    (taste.gems && count>0 && count<10 && (p.rating??0)>=4?4:0)+
    (taste.trending?21:6)*momentum/(1+momentum);
  return {score,momentum,matchesTaste:affinity>=0.35 && (personal??5)>2,
    percentage:Math.max(0,Math.min(100,Math.round(score)))};
}

export function compareDiscovery(a:{id:string;score:number;distanceMeters:number},b:typeof a){
  return Number(a.id.startsWith('geoapify:'))-Number(b.id.startsWith('geoapify:')) ||
    b.score-a.score || a.distanceMeters-b.distanceMeters || a.id.localeCompare(b.id);
}
