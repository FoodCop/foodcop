'use client';

import Link from 'next/link';
import {useState} from 'react';
import {createClient} from '@/lib/supabase/client';
import {photoLinks,type Contribution} from '@/components/scout/BranchCommunity';
import type {DirectoryEntry} from '@/lib/services/restaurantDirectory';

type Claim={id:string;business_id:string;listing_id:string;evidence:string;status:string;users:{display_name:string}|null};

export default function BranchModeration({rows}:{rows:DirectoryEntry[]}) {
  const [claims,setClaims]=useState<Claim[]>([]);
  const [posts,setPosts]=useState<Contribution[]>([]);
  const [links,setLinks]=useState(new Map<string,string>());
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [page,setPage]=useState(0);
  const [mode,setMode]=useState<'claims'|'posts'>('claims');
  const db=createClient();
  const branch=(id:string)=>rows.find(r=>r.id===id);
  async function load(section=mode,index=page){
    if(!db)return;
    setBusy(true);setError('');setMode(section);setPage(index);
    const start=index*20;
    if(section==='claims'){
      const {data,error}=await db.from('directory_claims')
        .select('*,users!business_id(display_name)').in('status',['pending','approved'])
        .order('status',{ascending:false}).order('created_at').range(start,start+19);
      setClaims(data??[]);
      if(error)setError(error.message);
    }else{
      const {data,error}=await db.from('directory_contributions').select('*,users(display_name)')
        .order('updated_at',{ascending:false}).range(start,start+19);
      setPosts(data??[]);
      if(error)setError(error.message);
      else setLinks(await photoLinks((data??[]).flatMap(p=>p.photos)));
    }
    setBusy(false);
  }
  async function decide(c:Claim,decision:string) {
    if(!db || !window.confirm('Set this ownership claim to '+decision+'?'))return;
    setBusy(true);
    const {error}=await db.rpc('decide_directory_claim',{request_id:c.id,decision});
    if(error){setError(error.message);setBusy(false);}
    else await load();
  }
  async function remove(p:Contribution){
    if(!db || !window.confirm('Remove this contribution and its photos?'))return;
    setBusy(true);
    const {error}=await db.from('directory_contributions').delete().eq('listing_id',p.listing_id)
      .eq('user_id',p.user_id).eq('updated_at',p.updated_at).select().single();
    if(error){setError('Could not remove. Refresh the queue.');setBusy(false);return;}
    if(p.photos.length)await db.storage.from('branch-photos').remove(p.photos);
    await load();
  }
  const count=mode==='claims'?claims.length:posts.length;
  return <details onToggle={e=>{if(e.currentTarget.open)void load();}}>
    <summary>Ownership claims &amp; community moderation</summary>
    <fieldset disabled={busy} className="d-grid gap-2 my-3">
      <div className="d-flex gap-2">
        <button className="btn btn-light" onClick={()=>load('claims',0)}>Claims</button>
        <button className="btn btn-light" onClick={()=>load('posts',0)}>Reviews &amp; photos</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {busy?'Loading…':!count?'No entries on this page.':mode==='claims'?claims.map(c=>
        <article className="border rounded p-3 text-break" key={c.id}>
          <strong>{branch(c.listing_id)?.name}</strong> · {c.status}
          <p>{branch(c.listing_id)?.address}</p>
          <Link href={'/profile/'+c.business_id}>{c.users?.display_name||'Business profile'}</Link>
          <p>{c.evidence}</p>
          {c.status==='pending'?<>
            <small className="d-block">Confirm the claimant’s authority independently for this address. <Link href="/admin/verification">Check business verification</Link></small>
            <button className="btn btn-dark" onClick={()=>decide(c,'approved')}>Approve</button>
            <button className="btn btn-light" onClick={()=>decide(c,'rejected')}>Reject</button>
          </>:<button className="btn btn-light" onClick={()=>decide(c,'revoked')}>Revoke</button>}
        </article>):posts.map(p=>
        <article className="border rounded p-3 text-break" key={p.listing_id+p.user_id}>
          <strong>{branch(p.listing_id)?.name}</strong> · {p.users?.display_name || 'FUZO member'}
          <p>{p.rating && p.rating+' ★ '}{p.body}</p>
          {p.photos.map(path=>links.has(path)&&<img key={path} src={links.get(path)} width="125" alt="Member upload"/>)}
          <button className="btn btn-light" onClick={()=>remove(p)}>Remove contribution</button>
        </article>)}
      <div>
        {page>0 && <button className="btn btn-light" onClick={()=>load(mode,page-1)}>Previous</button>}
        {count===20 && <button className="btn btn-light" onClick={()=>load(mode,page+1)}>Next</button>}
      </div>
    </fieldset>
  </details>;
}
