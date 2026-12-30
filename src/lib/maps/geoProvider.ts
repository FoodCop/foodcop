import type { Point } from './freeMap'

export type GeoQuery =
  | { action: 'autocomplete' | 'geocode'; text: string }
  | { action:'listing'; text:string }
  | { action: 'nearby' | 'reverse'; point: Point; radius?: number; offset?: number; name?: string }
  | { action: 'route'; start: Point; end: Point; mode: 'drive' | 'walk' | 'scooter' }
export type Venue = Point & { id: string; address: string; name: string; area?: string }
type Step = {instruction?: {text?: string; type?: string}; to_index: number; distance: number}
export type Journey = { steps: {text:string; maneuver:string; meters:number; end?:Point}[]; path: Point[]; meters: number; seconds: number }

function valid(p: Point) {
  return Number.isFinite(p?.lat) && Number.isFinite(p.lng) && Math.abs(p.lat)<=90 && Math.abs(p.lng)<=180
}

// Only allow specific provider parameters. Never forward arbitrary inbound fields.
export function buildRequest(q: GeoQuery): URL | null {
  const url = new URL('https://api.geoapify.com/')
  const params = url.searchParams
  switch (q?.action) {
    case 'autocomplete':
    case 'geocode':
      if (typeof q.text !== 'string' || q.text.trim().length < 3 || q.text.length > 180) return null
      url.pathname = q.action === 'autocomplete' ? '/v1/geocode/autocomplete' : '/v1/geocode/search'
      params.set('text', q.text.trim())
      params.set('filter','countrycode:ca')
      params.set('limit','5')
      break
    case 'listing':
      if (typeof q.text !== 'string' || q.text.trim().length < 2 || q.text.length > 180) return null
      url.pathname = '/v2/places'
      params.set('categories','catering.restaurant,catering.cafe,catering.fast_food')
      params.set('name',q.text.trim())
      // No GPS permission. Use a Canadian bounding box and check country codes below.
      params.set('filter','rect:-141,41.6,-52,83.2')
      params.set('limit','20')
      break
    case 'nearby':
    case 'reverse':
      if (!valid(q.point)) return null
      if (q.action === 'nearby') {
        url.pathname = '/v2/places'
        params.set('categories','catering.restaurant,catering.cafe,catering.fast_food')
        const radius = q.radius ?? 1000
        const offset = q.offset ?? 0
        if (!Number.isInteger(radius) || radius < 1 || radius > 100000 ||
            !Number.isInteger(offset) || offset < 0 || offset > 10000) return null
        if (q.name !== undefined) {
          if (typeof q.name !== 'string' || q.name.length > 180) return null
          if (q.name.trim()) params.set('name',q.name.trim())
        }
        params.set('filter', 'circle:'+q.point.lng+','+q.point.lat+','+radius)
        params.set('offset',String(offset))
        params.set('limit','20')
      } else {
        url.pathname = '/v1/geocode/reverse'
        params.set('lat',String(q.point.lat))
        params.set('lon',String(q.point.lng))
        params.set('limit','1')
      }
      break
    case 'route':
      if (!valid(q.start) || !valid(q.end) || !['drive','walk','scooter'].includes(q.mode)) return null
      // Local trips only for Scout.
      if (Math.hypot(q.start.lat-q.end.lat,q.start.lng-q.end.lng)>1) return null
      url.pathname = '/v1/routing'
      params.set('waypoints',[q.start,q.end].map(p=>p.lat+','+p.lng).join('|'))
      params.set('mode',q.mode)
      params.set('details','instruction_details')
      break
    default: return null
  }
  return url
}

type Feature = {
  properties: { lat:number; lon:number; country_code?:string; city?:string; suburb?:string; neighbourhood?:string; state?:string; name?:string; formatted?:string; place_id?:string; distance:number; time:number; legs?: {steps?: Step[]}[] }
  geometry: GeoJSON.Geometry
}
export async function queryProvider(url: URL, key: string): Promise<Venue[] | Journey> {
  const request = new URL(url)
  request.searchParams.set('apiKey',key)
  const res = await fetch(request,{cache:'no-store',signal:AbortSignal.timeout(8000)})
  if (!res.ok) throw Error('Provider unavailable')
  const {features}: {features:Feature[]} = await res.json()
  if (url.pathname === '/v1/routing') {
    const data = features[0]
    const geometry = data?.geometry
    const coords = geometry?.type === 'MultiLineString' ? geometry.coordinates.flat()
      : geometry?.type === 'LineString' ? geometry.coordinates : []
    const path = coords.map(([lng,lat])=>({lng,lat}))
    if (path.length<2 || !path.every(valid) || !Number.isFinite(data.properties.distance)
      || !Number.isFinite(data.properties.time)) throw Error('No route')
    const steps = (data.properties.legs?.[0]?.steps ?? []).flatMap(step => {
      const text = step.instruction?.text
      if (!text) return []
      return [{text, maneuver:String(step.instruction?.type ?? text).toUpperCase(),
        meters:step.distance, end:path[step.to_index]}]
    })
    return {path,steps,meters:data.properties.distance,seconds:data.properties.time}
  }
  return features.flatMap(({properties:p})=>{
    if (url.searchParams.get('filter')?.startsWith('rect:') && p.country_code !== 'ca') return []
    const point = {lat:p.lat,lng:p.lon}
    const name = p.name || (url.pathname !== '/v2/places' && p.formatted)
    if (!name || !valid(point)) return []
    const area = [...new Set([p.neighbourhood || p.suburb || p.city, p.city || p.state].filter(Boolean))].join(', ')
    return [{...point,area:area || undefined,id:'geoapify:'+(p.place_id || p.lat+','+p.lon),name,address:p.formatted || name}]
  })
}
