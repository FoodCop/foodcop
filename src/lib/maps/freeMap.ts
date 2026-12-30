import type * as Libre from 'maplibre-gl'

export type Point = { lat: number; lng: number }
export type Pin = Point & { id: string; color?: string; label?: string }
export type MapEvents = {
  select: (id: string) => void
  pick?: (point: Point) => void
  ready?: () => void
  error?: () => void
}
const xy = (p: Point): [number, number] => [p.lng, p.lat]

export function createFreeMap(lib: Pick<typeof Libre, 'Map' | 'NavigationControl' | 'LngLatBounds' | 'Marker'>, container: HTMLElement, center: Point, events: MapEvents, options: {controls?:boolean; attribution?:string[]} = {}) {
  const map = new lib.Map({
    container, style: 'https://tiles.openfreemap.org/styles/positron', center: xy(center), zoom: 11,
    attributionControl:{customAttribution:options.attribution}
  })
  if (options.controls !== false) map.addControl(new lib.NavigationControl({showCompass: false}))
  let pins: Pin[] = []
  let route: Point[] = []
  let disposed = false
  let marker: Libre.Marker | undefined
  const observer = new ResizeObserver(() => map.resize())
  observer.observe(container)

  function setPins(next: Pin[]) {
    pins = next
    map.getSource<Libre.GeoJSONSource>('venues')?.setData({
      type: 'FeatureCollection',
      features: pins.map((p,i) => ({
        type: 'Feature', geometry: {type:'Point', coordinates:xy(p)},
        properties: {key:p.id, color:p.color ?? '#f1c74d', label:p.label ?? String(i+1)}
      }))
    })
  }
  function setRoute(next: Point[]) {
    route = next
    map.getSource<Libre.GeoJSONSource>('path')?.setData({
      type:'FeatureCollection', features:route.length < 2 ? [] : [{
        type:'Feature', properties:{}, geometry:{type:'LineString',coordinates:route.map(xy)}
      }]
    })
  }
  function addMarker(p: Point, options: Libre.MarkerOptions) {
    return new lib.Marker(options).setLngLat(xy(p)).addTo(map)
  }
  function locate(p: Point | null, onDrag?: (point:Point)=>void) {
    marker?.remove()
    if (!p) return
    const pin = addMarker(p,{color:'#215bb5',draggable:!!onDrag})
    if (onDrag) pin.on('dragend',()=>{
      const {lat,lng} = pin.getLngLat().wrap()
      onDrag({lat,lng})
    })
    marker = pin
  }
  function fit(points: Point[] = pins, padding: number | Libre.PaddingOptions = 54) {
    if (!points.length) return
    const bounds = new lib.LngLatBounds()
    points.forEach(p => bounds.extend(xy(p)))
    map.fitBounds(bounds,{padding,maxZoom:18,duration:0})
  }
  map.on('error', () => { if (!map.isStyleLoaded() && !map.getSource('venues')) events.error?.() })
  map.on('load', () => {
    map.addSource('path',{type:'geojson',data:{type:'FeatureCollection',features:[]}})
    map.addLayer({id:'route',type:'line',source:'path',paint:{'line-width':5,'line-color':'#215bb5'}})
    map.addSource('venues',{type:'geojson',cluster:true,clusterRadius:26,clusterMaxZoom:14,data:{type:'FeatureCollection',features:[]}})
    const cluster: Libre.ExpressionSpecification = ['has','point_count']
    map.addLayer({id:'dots',type:'circle',source:'venues',paint:{
      'circle-color':['case',cluster,'#22241f',['get','color']],
      'circle-radius':['case',cluster,18,14],'circle-stroke-color':'#fff','circle-stroke-width':2
    }})
    map.addLayer({id:'numbers',type:'symbol',source:'venues',layout:{
      'text-field':['to-string',['coalesce',['get','point_count'],['get','label']]],
      'text-font':['Noto Sans Bold'],'text-size':12,'text-allow-overlap':true
    },paint:{'text-color':['case',cluster,'#fff','#22241f']}})
    map.on('click', async e => {
      const [feature] = map.queryRenderedFeatures(e.point,{layers:['dots']})
      if (!feature) return events.pick?.({lat:e.lngLat.lat,lng:e.lngLat.wrap().lng})
      if (!feature.properties.cluster) return events.select(feature.properties.key)
      if (feature.geometry.type !== 'Point') return
      const source = map.getSource<Libre.GeoJSONSource>('venues')
      if (!source) return
      try {
        const zoom = await source.getClusterExpansionZoom(feature.properties.cluster_id)
        const [lng,lat] = feature.geometry.coordinates
        if (!disposed) map.easeTo({center:[lng,lat],zoom})
      } catch { if (!disposed) events.error?.() }
    })
    map.on('mouseenter','dots',()=>map.getCanvas().style.cursor='pointer')
    map.on('mouseleave','dots',()=>map.getCanvas().style.cursor='')
    setPins(pins)
    setRoute(route)
    events.ready?.()
  })
  return {map,addMarker,setPins,setRoute,locate,fit,destroy() {
    disposed = true
    observer.disconnect()
    marker?.remove()
    map.remove()
  }}
}
export type FreeMap = ReturnType<typeof createFreeMap>

export function currentLocation(): Promise<Point> {
  return new Promise((resolve,reject) => {
    if (!navigator.geolocation) return reject(new Error('Location unavailable'))
    navigator.geolocation.getCurrentPosition(({coords}) => resolve({
      lat:coords.latitude,lng:coords.longitude
    }),reject,{timeout:10000,maximumAge:60000})
  })
}

