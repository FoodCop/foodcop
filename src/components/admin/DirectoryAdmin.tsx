'use client';

import DirectoryImports from './DirectoryImports';
import BranchModeration from './BranchModeration';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { AdminVerificationService } from '@/lib/services/adminVerificationService';
import { createClient } from '@/lib/supabase/client';
import { HoursEditor } from '@/components/onboarding/steps/BusinessSteps';
import { WEEK_ORDER, type WeeklyHours } from '@/lib/restaurant/hours';
import { sameRestaurant, matchesQuery, type DirectoryEntry } from '@/lib/services/restaurantDirectory';

type Row = DirectoryEntry & {visible:boolean; updated_at:string; source:string};
const blank: Row = {id:'',name:'',address:'',lat:NaN,lng:NaN,cuisines:[],photos:[],hours:{},
  hours_source:'',visible:false,updated_at:'',source:'FUZO admin'};

export default function DirectoryAdmin() {
  const [revision,setRevision]=useState(0);
  const [limit,setLimit]=useState(50);
  const [rows,setRows]=useState<Row[]>([]);
  const [status,setStatus]=useState('Loading…');
  const [query,setQuery]=useState('');
  const [draft,setDraft]=useState<Row|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [incomplete,setIncomplete]=useState(false);

  useEffect(()=>{
    let active=true;
    async function load(){
      const db=createClient();
      if(!db || !await AdminVerificationService.isAdmin()) {
        if(active) setStatus('Admins only');
        return;
      }
      const all:Row[]=[];
      for(let offset=0; ; offset+=500){
        const {data,error}=await db.from('restaurant_directory').select('*').order('id').range(offset,offset+499);
        if(!active) return;
        if(error){setStatus(error.message);return;}
        all.push(...data);
        if(data.length<500) break;
      }
      setRows(all);
      setStatus('');
    }
    void load().catch(()=>{if(active) setStatus('Unable to load the directory.');});
    return ()=>{active=false;};
  },[revision]);

  function edit(row:Row|null){setDraft(row);setError('');}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const db=createClient();
    if(!draft || !db || busy) return;
    const form=new FormData(event.currentTarget);
    const name=String(form.get('name')).trim(),address=String(form.get('address')).trim();
    const lat=Number(form.get('lat')),lng=Number(form.get('lng'));
    const cuisines=[...new Set(String(form.get('cuisines')).split(',').map(s=>s.trim()).filter(Boolean))];
    const hours_source=String(form.get('source') || '').trim() || null;
    const files=form.getAll('photos').filter((f):f is File=>typeof f!=='string' && f.size>0);
    const photos=[...draft.photos];
    if(!name || !address || cuisines.length>10) return setError('Enter a name, address and up to ten cuisines.');
    if(rows.some(r=>r.id!==draft.id && sameRestaurant(r,{name,address,lat,lng}))) return setError('This restaurant is already nearby. Edit its existing listing.');
    if(files.length+photos.length>6 || files.some(f=>f.size>5242880 || !['image/jpeg','image/png','image/webp'].includes(f.type)))
      return setError('Use up to six JPG, PNG or WebP photos, each up to 5 MB.');
    const hours:WeeklyHours={};
    if(Object.keys(draft.hours).length){
      if(!hours_source) return setError('Enter the source for these hours.');
      for(const day of WEEK_ORDER) hours[day]=draft.hours[day] ?? {closed:true,open:'09:00',close:'17:00'};
    }
    setBusy(true);
    setError('');
    try{
      const bucket=db.storage.from('directory-photos');
      for(const file of files){
        const {data,error}=await bucket.upload(crypto.randomUUID()+'.'+file.type.split('/')[1],file);
        if(error) throw error;
        photos.push(bucket.getPublicUrl(data.path).data.publicUrl);
      }
      const changes={name,address,lat,lng,cuisines,photos,hours,hours_source,visible:draft.visible};
      const table=db.from('restaurant_directory');
      const request=draft.id ? table.update(changes).eq('id',draft.id).eq('updated_at',draft.updated_at) : table.insert(changes);
      const {data,error}=await request.select().maybeSingle();
      if(error) throw error;
      if(!data) throw new Error('This entry has changed. Reload before editing.');
      setRows(old=>[data,...old.filter(r=>r.id!==data.id)]);
      setQuery('');
      setIncomplete(false);
      edit(null);
    }catch(e){setError(e instanceof Error ? e.message : 'Could not save. Check for duplicate records.');}
    finally{setBusy(false);}
  }
  const results=rows.filter(r=>matchesQuery(r,query) && (!incomplete || !r.photos.length || !r.cuisines.length || !Object.keys(r.hours).length));
  return <div className="fz-onb fz-admin">
    <header className="fz-onb__top"><Link href="/admin" className="fz-onb__back">← Admin dashboard</Link></header>
    <main className="fz-admin__main">
      <h1 className="fz-onb__title">Restaurant directory</h1>
      {status ? <p role="status">{status}</p> : draft ?
        <form onSubmit={save}>
          <fieldset disabled={busy} className="d-grid gap-3">
            <strong>{draft.id ? 'Edit restaurant' : 'Add restaurant'}</strong>
            <small>{draft.source} · Toronto local time</small>
            <label>Name<input className="form-control" name="name" defaultValue={draft.name} required maxLength={150}/></label>
            <label>Street address and city<input className="form-control" name="address" defaultValue={draft.address} required maxLength={250}/></label>
            <div className="row">
              <label className="col">Latitude<input className="form-control" type="number" name="lat" step="any" min="-90" max="90" defaultValue={draft.id?draft.lat:''} required/></label>
              <label className="col">Longitude<input className="form-control" type="number" name="lng" step="any" min="-180" max="180" defaultValue={draft.id?draft.lng:''} required/></label>
            </div>
            <label>Cuisines, separated by commas<input className="form-control" name="cuisines" defaultValue={draft.cuisines.join(', ')}/></label>
            <label>Venue photos<input type="file" multiple name="photos" accept="image/jpeg,image/png,image/webp" className="form-control"/></label>
            <small>Only upload photos you have permission to publish. Files are public even on drafts. The first photo is the cover.</small>
            <div className="d-flex flex-wrap gap-2">{draft.photos.map(url=><button type="button" className="btn btn-light" key={url}
              onClick={()=>setDraft({...draft,photos:draft.photos.filter(p=>p!==url)})}><img src={url} alt="" width="60"/> Remove</button>)}</div>
            <HoursEditor label="Weekly hours" value={draft.hours} onChange={hours=>setDraft({...draft,hours})}/>
            {Object.keys(draft.hours).length>0 && <>
              <label>Public hours source<input className="form-control" name="source" required defaultValue={draft.hours_source ?? ''} placeholder="Public URL or Owner confirmed"/></label>
              <button type="button" className="btn btn-light" onClick={()=>setDraft({...draft,hours:{},hours_source:null})}>Mark hours unknown</button>
            </>}
            <label><input type="checkbox" checked={draft.visible} onChange={e=>setDraft({...draft,visible:e.target.checked})}/> Published in discovery</label>
            {error && <p role="alert" className="text-danger">{error}</p>}
            <button className="btn btn-dark rounded-pill">{busy?'Saving…':draft.visible?'Save and publish':'Save hidden'}</button>
            <button type="button" className="btn btn-light rounded-pill" onClick={()=>edit(null)}>Cancel</button>
          </fieldset>
        </form> :
        <div className="d-grid gap-3">
          <button className="btn btn-dark rounded-pill" onClick={()=>edit(blank)}>Add restaurant</button>
          <DirectoryImports onChange={()=>setRevision(v=>v+1)}/>
          <BranchModeration rows={rows}/>
          <input className="form-control" aria-label="Search restaurants" placeholder="Search by name, address or cuisine" value={query} onChange={e=>setQuery(e.target.value)}/>
          <label><input type="checkbox" checked={incomplete} onChange={e=>setIncomplete(e.target.checked)}/> Missing photos, cuisines or hours</label>
          <small>{results.length} of {rows.length} restaurants · {rows.filter(r=>!Object.keys(r.hours).length).length} without hours</small>
          {results.slice(0,limit).map(r=><button className="fz-admin-link text-start" key={r.id} onClick={()=>edit(r)}>
            <span><strong>{r.name}</strong><span>{r.address}</span><small>{r.visible?'Published':'Hidden'} · {r.photos.length} photos · {Object.keys(r.hours).length?'Hours added':'Hours unknown'}</small></span>
            Edit
          </button>)}
          {results.length>limit && <button className="btn btn-light" onClick={()=>setLimit(limit+50)}>Load more restaurants</button>}
        </div>}
    </main>
  </div>;
}
