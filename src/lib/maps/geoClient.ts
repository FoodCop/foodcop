import type { GeoQuery, Journey, Venue } from './geoProvider'

export async function geoQuery<Q extends GeoQuery>(
  query: Q, signal?: AbortSignal
): Promise<Q extends {action:'route'} ? Journey : Venue[]> {
  const res = await fetch('/api/geo',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(query),signal
  })
  if (!res.ok) throw Error((await res.json().catch(()=>null))?.error || 'unavailable')
  return res.json()
}

// One instance per input. Cancel when the view unmounts.
export function addressSuggestions(update:(matches:Venue[])=>void, onError:(error:unknown)=>void) {
  let timer: ReturnType<typeof setTimeout>
  let active: AbortController | undefined
  function cancel() {
    clearTimeout(timer)
    active?.abort()
  }
  function search(text:string) {
    cancel()
    if (text.trim().length<3) return update([])
    const {signal} = active = new AbortController()
    timer = setTimeout(async()=>{
      try {
        const matches = await geoQuery({action:'autocomplete',text},signal)
        if (!signal.aborted) update(matches)
      } catch (e) { if (!signal.aborted) onError(e) }
    },350)
  }
  return {search,cancel}
}
