'use client';

import {useEffect,useMemo,useRef,useState} from 'react';
import {createClient} from '@/lib/supabase/client';
import {DAY_LABELS,WEEK_ORDER,formatDay} from '@/lib/restaurant/hours';

import {assess,matches,reviewBatches,type Candidate} from '@/lib/restaurant/importReview';

type Item={id:string;payload:Candidate;reason:string|null};
type Decision='published'|'draft'|'rejected';
const size=25;

export default function DirectoryImports({onChange}:{onChange:()=>void}){
  const [open,setOpen]=useState(false);
  const [file,setFile]=useState<File>();
  const [items,setItems]=useState<Item[]>([]);
  const [query,setQuery]=useState('');
  const [quality,setQuality]=useState('');
  const [cuisine,setCuisine]=useState('');
  const stop=useRef(false);
  const [reviewing,setReviewing]=useState(false);
  const [page,setPage]=useState(0);
  const [filter,setFilter]=useState('pending');
  const [selected,setSelected]=useState<string[]>([]);
  const [version,setVersion]=useState(0);
  const [message,setMessage]=useState('');
  const [failure,setFailure]=useState('');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(false);
  const [note,setNote]=useState('');

  const today=new Date().toISOString().slice(0,10);
  const rows=useMemo(()=>items.map(item=>({...item,...assess(item.payload,today)})),[items,today]);
  const cuisines=[...new Set(rows.flatMap(r=>r.payload.cuisines))].sort();
  const issues=[...new Set(rows.flatMap(r=>r.issues))].sort();
  const filtered=rows.filter(r=>matches(r.payload,r.issues,query,cuisine,quality));
  const count=filtered.length;
  const current=filtered.slice(page*size,(page+1)*size);
  const checked=new Set(selected);
  const chosen=filtered.filter(r=>checked.has(r.id));
  const flagged=chosen.filter(r=>r.issues.length).length;
  const blocked=chosen.some(r=>r.blocked);
  function resetSelection(){setPage(0);setSelected([]);setNote('');}
  function resetFilters(){resetSelection();setQuery('');setCuisine('');setQuality('');}

  useEffect(()=>{
    const db=createClient();
    if(!db || !open)return;
    let active=true;
    async function load(){
      setLoading(true);
      const result:Item[]=[];
      try{
        // Keyset pagination keeps later pages stable if another admin reviews a row.
        while(active){
          let request=db!.from('directory_imports').select('id,payload,reason')
            .eq('status',filter).order('id').limit(250);
          if(result.length)request=request.gt('id',result[result.length-1].id);
          const {data,error}=await request;
          if(!active)return;
          if(error)throw new Error(error.message);
          if(!data.length)break;
          result.push(...data);
          if(data.length<250)break;
        }
        if(active)setItems(result);
      }catch(e){
        if(active){setItems([]);setFailure(e instanceof Error?e.message:'Could not load imports.');}
      }finally{
        if(active){setSelected([]);setPage(0);setLoading(false);}
      }
    }
    void load();
    return ()=>{active=false;};
  },[open,filter,version]);

  async function stage(){
    const db=createClient();
    if(!db || !file)return;
    setBusy(true);setFailure('');setMessage('');
    try{
      if(file.size>25*1024*1024)throw new Error('Choose a JSON file under 25 MB.');
      const pack=JSON.parse(await file.text());
      if(pack.format!=='fuzo-toronto-1'||!Array.isArray(pack.rows)||!pack.rows.length||pack.rows.length>10000)
        throw new Error('Choose a FUZO Toronto review file with 1–10,000 candidates.');
      let added=0,duplicates=0,invalid=0,skipped=0;
      for(let i=0;i<pack.rows.length;i+=100){
        const {data,error}=await db.rpc('stage_directory_import',{items:pack.rows.slice(i,i+100)});
        if(error)throw new Error(error.message+' Retry the same file to resume.');
        added+=data.added;duplicates+=data.duplicates;invalid+=data.invalid;skipped+=data.skipped;
        setMessage(Math.min(i+100,pack.rows.length)+' of '+pack.rows.length+' checked · '+added+' staged · '+duplicates+' duplicates · '+invalid+' invalid · '+skipped+' already reviewed or queued');
      }
    }catch(e){setFailure(e instanceof Error?e.message:'Import interrupted. Retry the same file.');}
    finally{resetFilters();setFilter('pending');setVersion(v=>v+1);setBusy(false);}
  }

  async function review(decision:Decision){
    const db=createClient();
    if(!db || busy || !chosen.length || (blocked && decision!=='rejected'))return;
    const action={published:'Publish publicly',draft:'Save as hidden drafts',rejected:'Reject'}[decision];
    const ids=chosen.map(r=>r.id);
    if(!window.confirm(action+' · '+ids.length+' restaurants across all selected pages? '+flagged+
      ' have quality warnings. Completed batches cannot be undone here.'))return;
    stop.current=false;
    setFailure('');setMessage('');setBusy(true);setReviewing(true);
    let completed=0;
    try{
      await reviewBatches(ids,async batch=>{
        const {data,error}=await db.rpc('review_directory_import',{ids:batch,decision,note:note.trim()||null});
        if(error)throw new Error(error.message);
        return data;
      },done=>{
        completed=done;
        setMessage(done+' of '+ids.length+' reviewed · '+decision);
      },()=>stop.current);
      if(completed<ids.length)setMessage('Stopped after '+completed+' of '+ids.length+' · '+decision);
    }catch(e){
      setFailure(completed+' of '+ids.length+' confirmed. '+(e instanceof Error?e.message:'Review interrupted.')+
        ' Check the refreshed queue before retrying.');
    }finally{
      resetSelection();setVersion(v=>v+1);setBusy(false);setReviewing(false);
      if(decision!=='rejected')onChange();
    }
  }

  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Toronto restaurant imports</summary>
    <fieldset className="d-grid gap-2 mt-3" disabled={busy||loading}>
      <small>Upload the Toronto review JSON. Staged listings stay private until approved. Check each branch and its hours before publishing.</small>
      <input type="file" className="form-control" aria-label="Toronto review file" accept=".json" onChange={e=>setFile(e.target.files?.[0])}/>
      <button className="btn btn-dark rounded-pill" disabled={!file} onClick={stage}>Stage for review</button>
      {message && <small role="status">{message}</small>}
      {failure && <small className="text-danger" role="alert">{failure}</small>}
      <select aria-label="Import status" className="form-select" value={filter} onChange={e=>{resetFilters();setItems([]);setFilter(e.target.value);setFailure('');}}>
        <option value="pending">Pending review</option><option value="draft">Imported as drafts</option>
        <option value="published">Published at import</option><option value="rejected">Rejected</option>
      </select>
      <input type="search" className="form-control" aria-label="Search imports" placeholder="Name, address, cuisine or ID" value={query}
        onChange={e=>{resetSelection();setQuery(e.target.value);}}/>
      <select className="form-select" aria-label="Cuisine" value={cuisine} onChange={e=>{resetSelection();setCuisine(e.target.value);}}>
        <option value="">All cuisines</option>
        {cuisine&&!cuisines.includes(cuisine)&&<option>{cuisine}</option>}
        {cuisines.map(c=><option key={c}>{c}</option>)}
      </select>
      <select className="form-select" aria-label="Data quality" value={quality} onChange={e=>{resetSelection();setQuality(e.target.value);}}>
        <option value="">All quality levels</option><option value="ready">No warnings</option>
        <option value="flagged">Needs attention</option>
        {quality&&!['ready','flagged',...issues].includes(quality)&&<option>{quality}</option>}
        {issues.map(issue=><option key={issue}>{issue}</option>)}
      </select>
      <div className="d-flex gap-2 flex-wrap">
        <button className="btn btn-light" onClick={resetFilters}>Clear filters</button>
        <button className="btn btn-light" onClick={()=>{resetSelection();setFailure('');setVersion(v=>v+1);}}>Refresh</button>
      </div>
      <small role="status">{loading?'Loading...':count+' of '+rows.length+' records · '+filtered.filter(r=>r.issues.length).length+' with warnings'+
        (count?' · Page '+(page+1)+' of '+Math.ceil(count/size):'')}</small>
      {filter==='pending' && count>0 && <div className="d-flex gap-2 flex-wrap">
        <button className="btn btn-light" onClick={()=>setSelected([...new Set([...selected,...current.map(r=>r.id)])])}>Select page</button>
        <button className="btn btn-light" onClick={()=>setSelected(filtered.map(r=>r.id))}>Select all matches ({count})</button>
        <button className="btn btn-light" disabled={!selected.length} onClick={()=>setSelected([])}>Clear selection</button>
      </div>}
      {filter==='pending' && !!chosen.length && <>
        <small>{chosen.length} selected · {flagged} with warnings{blocked && ' · Remove inspection failures to publish or save drafts'}</small>
        <input aria-label="Review note" className="form-control" value={note} maxLength={500} placeholder="Optional review note" onChange={e=>setNote(e.target.value)}/>
        <button className="btn btn-dark rounded-pill" disabled={blocked} onClick={()=>review('published')}>Publish selected ({chosen.length})</button>
        <button className="btn btn-light" disabled={blocked} onClick={()=>review('draft')}>Save hidden for editing</button>
        <button className="btn btn-light" onClick={()=>review('rejected')}>Reject selected</button>
      </>}
      {current.map(({id,payload:p,reason,issues})=><article key={id} className="border rounded p-3 text-break">
        <label>{filter==='pending' && <input type="checkbox" checked={selected.includes(id)}
          onChange={e=>setSelected(old=>e.target.checked?[...old,id]:old.filter(i=>i!==id))}/>} <strong>{p.name}</strong></label>
        <div>{p.address}</div>
        <small>{p.lat}, {p.lng} · DineSafe {p.inspection_status} {p.inspected} · {id}</small>
        <div>{p.cuisines.join(' · ')}</div>
        {issues.length>0 && <small className="text-muted">{issues.join(' · ')}</small>}
        {p.osm && <div><a href={p.osm} target="_blank" rel="noreferrer">OpenStreetMap source</a></div>}
        {Object.keys(p.hours).length>0 && <details><summary>Weekly hours</summary>
          {WEEK_ORDER.map(day=><div key={day}>{DAY_LABELS[day]} · {formatDay(p.hours[day])}</div>)}</details>}
        {reason && <small>{reason}</small>}
      </article>)}
      <div>{page>0 && <button className="btn btn-light" onClick={()=>setPage(page-1)}>Previous</button>}
        {(page+1)*size<count && <button className="btn btn-light" onClick={()=>setPage(page+1)}>Next</button>}</div>
      <small>Contains information licensed under the <a href="https://open.toronto.ca/open-data-license/">Open Government Licence – Toronto</a>. © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></small>
    </fieldset>
    {reviewing && <button className="btn btn-light" onClick={()=>{stop.current=true;}}>Stop after current batch</button>}
  </details>;
}
