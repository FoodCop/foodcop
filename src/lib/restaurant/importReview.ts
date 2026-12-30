import type {WeeklyHours} from './hours';

export type Candidate={
  id:string;name:string;address:string;lat:number;lng:number;inspected:string;
  inspection_status:string;cuisines:string[];hours:WeeklyHours;osm:string|null;flags:string[];
};

export function assess(p:Candidate,today:string){
  const warnings=new Set(p.flags);
  if(!p.cuisines.length)warnings.add('Cuisine unknown');
  if(Object.keys(p.hours).length!==7)warnings.add('Hours unknown');
  if(!p.osm)warnings.add('No OSM source');
  const age=(Date.parse(today)-Date.parse(p.inspected))/86400000;
  const blocked=p.inspection_status!=='Pass'||!(age>=0&&age<=365);
  if(blocked)warnings.add('Inspection requires recheck');
  return {issues:[...warnings],blocked};
}

export function matches(p:Candidate,issues:string[],query:string,cuisine:string,quality:string){
  return (!cuisine||p.cuisines.includes(cuisine)) &&
    (!quality || (quality==='ready'? !issues.length : quality==='flagged'? !!issues.length : issues.includes(quality))) &&
    [p.name,p.address,p.id,...p.cuisines].join(' ').toLowerCase().includes(query.trim().toLowerCase());
}

// Each RPC is atomic. Stop on the first failure and never retry an uncertain write.
export async function reviewBatches(ids:string[],submit:(batch:string[])=>Promise<number>,
  progress:(done:number)=>void,stop:()=>boolean){
  let done=0;
  while(done<ids.length&&!stop()){
    const batch=ids.slice(done,done+25);
    if(await submit(batch)!==batch.length)throw new Error('Unexpected review count. Check the refreshed queue.');
    done+=batch.length;
    progress(done);
  }
  return done;
}
