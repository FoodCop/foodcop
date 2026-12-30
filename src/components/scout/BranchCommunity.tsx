'use client';

import { useState, useEffect, useCallback, type FormEvent } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/auth/AuthProvider';
import VerifiedBadge from '@/components/business/VerifiedBadge';
import { createClient } from '@/lib/supabase/client';

export type Contribution = {
  listing_id:string; user_id:string; rating:number|null; body:string;
  photos:string[]; updated_at:string;
  users?:{display_name:string|null}|null;
};

const bucket='branch-photos';
export async function photoLinks(paths:string[]) {
  const db=createClient();
  if(!db || !paths.length) return new Map<string,string>();
  const {data}=await db.storage.from(bucket).createSignedUrls(paths,3600);
  return new Map((data??[]).flatMap(p=>p.path && p.signedUrl ? [[p.path,p.signedUrl] as const] : []));
}

export default function BranchCommunity({id,tab,changed}:{id:string;tab:string;changed:()=>void}) {
  const {user}=useAuth();
  const member=user?.is_anonymous ? undefined : user?.id;
  const [version,reload]=useState(0);
  const [state,setState]=useState<{
    member?:string;owner?:string;business:boolean;claim?:string;rows:Contribution[];
    links:Map<string,string>;rating:number|null;count:number;
  }>();
  const [editing,setEditing]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const refresh=useCallback(()=>{setEditing(false);reload(v=>v+1);changed();},[changed]);
  useEffect(()=>{
    let live=true;
    async function load(){
      const db=createClient();
      if(!db)return;
      const [listing,feed,account]=await Promise.all([
        db.from('directory_discovery').select('owner_id,rating,review_count').eq('id',id).maybeSingle(),
        db.from('directory_contributions').select('*,users(display_name)').eq('listing_id',id).order('updated_at',{ascending:false}),
        member?db.rpc('is_business',{p_user:member}):null,
      ]);
      if(listing.error && !['PGRST205','42P01'].includes(listing.error.code))throw new Error();
      if(!listing.data || listing.error)return;
      if(feed.error || account?.error) throw new Error();
      const business=account?.data===true;
      const claim=business && member ? await db.from('directory_claims').select('status').eq('business_id',member)
        .eq('listing_id',id).order('created_at',{ascending:false}).limit(1).maybeSingle():null;
      const rows:Contribution[]=feed.data??[];
      const links=await photoLinks(rows.flatMap(r=>r.photos));
      if(live)setState({member,business,claim:claim?.data?.status,owner:listing.data.owner_id,rows,links,
        rating:listing.data.rating,count:listing.data.review_count});
    }
    void load().catch(()=>{if(live)setError('Unable to load the community. Please reopen this listing.');});
    return ()=>{live=false;};
  },[id,member,version]);
  const mine=state?.rows.find(r=>r.user_id===member);
  const storage=createClient()?.storage.from(bucket);

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const db=createClient();
    if(!member || !db || !storage || busy)return;
    const form=new FormData(event.currentTarget);
    const added:string[]=[];
    setBusy(true);setError('');
    try{
      if(state?.business){
        const {error}=await db.from('directory_claims').insert({listing_id:id,evidence:String(form.get('evidence')).trim()});
        if(error)throw new Error(error.code==='23505'?'A claim is already pending.':error.message);
      }else{
        const rating=Number(form.get('rating'))||null;
        const body=String(form.get('body')??'').trim();
        const keep=form.getAll('keep').map(String);
        const files=form.getAll('photos').filter((f):f is File=>typeof f!=='string' && f.size>0);
        if(!rating && (body || !keep.length && !files.length))throw new Error('Choose a rating for a review or add a photo.');
        if(keep.length+files.length>4 || files.some(f=>f.size>5242880 || !['image/jpeg','image/png','image/webp'].includes(f.type)))
          throw new Error('Choose up to four JPG, PNG or WebP images of 5 MB each.');
        for(const file of files){
          const path=member+'/'+crypto.randomUUID()+'.'+file.type.split('/')[1];
          const {error}=await storage.upload(path,file);
          if(error)throw error;
          added.push(path);
        }
        const values={rating,body,photos:[...keep,...added]};
        const table=db.from('directory_contributions');
        const query=mine?table.update(values).eq('user_id',member).eq('listing_id',id).eq('updated_at',mine.updated_at)
          :table.insert({...values,listing_id:id});
        const {error}=await query.select('user_id').single();
        if(error)throw new Error('Could not save your contribution. Reopen the listing and try again.');
        added.length=0;
        const removed=mine?.photos.filter(p=>!keep.includes(p))??[];
        if(removed.length)await storage.remove(removed);
      }
      refresh();
    }catch(e){
      if(added.length)await storage.remove(added);
      setError(e instanceof Error?e.message:'Unable to save. Please try again.');
    }finally{setBusy(false);}
  }

  async function remove(){
    const db=createClient();
    if(!db || !mine || !member || !window.confirm('Delete your review and photos for this restaurant?'))return;
    setBusy(true);
    const {error}=await db.from('directory_contributions').delete().eq('listing_id',id)
      .eq('user_id',member).eq('updated_at',mine.updated_at).select('user_id').single();
    if(error)setError('Could not delete. Reopen this listing and try again.');
    else{
      if(mine.photos.length)await storage?.remove(mine.photos);
      refresh();
    }
    setBusy(false);
  }

  if(!state || state.member!==member)return error?<p role="alert">{error}</p>:null;
  const review=tab==='reviews';
  const photos=tab==='photos';
  const loginUrl='/login?next='+encodeURIComponent(location.pathname+location.search);
  const login=<Link className="btn btn-sm btn-light rounded-pill" href={loginUrl}>Sign in to contribute</Link>;
  return <div className="mb-3">
    {tab==='overview' && (state.owner?
      <Link href={'/profile/'+state.owner} className="scout-modal__fuzo-cta">Business profile <VerifiedBadge size="sm"/></Link>
      :state.business?state.claim==='pending'?<p role="status">Ownership claim pending admin review</p>
      :state.claim==='approved'?<p>Claim approved. Check your business verification status.</p>
      :<details><summary>Claim this restaurant</summary>
        {state.claim && <p>Previous claim {state.claim}</p>}
        <form onSubmit={submit} className="d-grid gap-2 my-2">
          <label>Tell FUZO how to verify your authority for this branch
            <textarea name="evidence" className="form-control" required minLength={10} maxLength={1200}
              placeholder="Your role and a business contact or official website. Do not include passwords or ID documents."/>
          </label>
          <small>Only you and FUZO admins can read this. Approval also requires a verified business account.</small>
          <button className="btn btn-dark rounded-pill" disabled={busy}>Submit claim</button>
        </form>
      </details>:<small>Own this restaurant? {member?'Use your business account to claim it.':<Link href={loginUrl}>Sign in with a business account</Link>}</small>)}
    {(review || photos) && <>
      {!member?login:!state.business && !editing && <div className="d-flex gap-2 mb-2">
        <button className="btn btn-sm btn-dark rounded-pill" onClick={()=>{setEditing(true);setError('');}}>
          {mine?'Edit contribution':review?'Write a review':'Add photos'}
        </button>
        {mine && <button disabled={busy} className="btn btn-sm btn-light" onClick={remove}>Delete</button>}
      </div>}
      {editing && !state.business && member && <form onSubmit={submit} className="d-grid gap-2 mb-3">
        <label>Rating<select name="rating" className="form-select" defaultValue={mine?.rating??''}>
          <option value="">Photos only</option>
          {[5,4,3,2,1].map(n=><option key={n} value={n}>{n} ★</option>)}
        </select></label>
        <textarea aria-label="Review" className="form-control" name="body" maxLength={1500} defaultValue={mine?.body} placeholder="How was your visit?"/>
        {mine?.photos.map((p,i)=><label key={p}><input name="keep" type="checkbox" defaultChecked value={p}/> Keep photo {i+1} <img width="55" alt="" src={state.links.get(p)}/></label>)}
        <label>Public photos · up to 4<input className="form-control" type="file" multiple name="photos" accept="image/jpeg,image/png,image/webp"/></label>
        <button className="btn btn-dark rounded-pill" disabled={busy}>{busy?'Saving…':'Publish'}</button>
        <button className="btn btn-light" type="button" disabled={busy} onClick={()=>setEditing(false)}>Cancel</button>
      </form>}
      {review && <div className="scout-modal__rating-summary">
        <div className="scout-modal__rating-big">{state.rating??'New'}</div>
        <span>{state.count} {state.count===1?'review':'reviews'}</span>
      </div>}
      {state.rows.filter(r=>review?r.rating:r.photos.length).map(r=><div className="scout-modal__review" key={r.user_id}>
        <strong>{r.users?.display_name||'FUZO member'}</strong>
        {review && <><div className="scout-modal__stars">{'★'.repeat(r.rating??0)}</div><p className="scout-modal__review-text">{r.body}</p></>}
        <div className="scout-modal__review-photos">{r.photos.map(p=>state.links.has(p)&&<img key={p} src={state.links.get(p)} loading="lazy" alt="Member photo"/>)}</div>
      </div>)}
    </>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>;
}
