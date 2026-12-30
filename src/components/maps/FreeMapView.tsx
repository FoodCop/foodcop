'use client'

import { useEffect, useRef, useState, useEffectEvent } from 'react'
import 'maplibre-gl/dist/maplibre-gl.css'
import { createFreeMap, type FreeMap, type Point, type Pin } from '@/lib/maps/freeMap'

type Props = {
  initialCenter: Point
  controls?: boolean
  geoapifyCredit?: boolean
  showTorontoCredit?: boolean
  pins: Pin[]
  route?: Point[]
  location?: Point | null
  draggable?: boolean
  className?: string
  onSelect: (id:string)=>void
  onPick?: (point:Point)=>void
  onReady?: (controller:FreeMap)=>void
  onError?: ()=>void
}

export default function FreeMapView(props: Props) {
  const container = useRef<HTMLDivElement>(null)
  const center = useRef(props.initialCenter)
  const options = useRef({
    controls:props.controls,
    attribution:[
      ...(props.geoapifyCredit === false ? [] : ['<a href="https://www.geoapify.com/">Powered by Geoapify</a>']),
      ...(props.showTorontoCredit ? ['<a href="https://open.toronto.ca/open-data-license/">Contains information licensed under the Open Government Licence – Toronto</a>'] : []),
    ],
  })
  const [controller,setController] = useState<FreeMap>()
  const select = useEffectEvent((id:string)=>props.onSelect(id))
  const pick = useEffectEvent((p:Point)=>props.onPick?.(p))
  const ready = useEffectEvent((instance:FreeMap)=>props.onReady?.(instance))
  const error = useEffectEvent(()=>props.onError?.())
  useEffect(()=>{
    let cancelled = false
    let instance: FreeMap | undefined
    import('maplibre-gl').then(lib=>{
      if (cancelled || !container.current) return
      instance = createFreeMap(lib.default ?? lib,container.current,center.current,{
        select:id=>select(id),pick:p=>pick(p),error:()=>error(),
        ready:()=>{ if (instance) ready(instance) }
      },options.current)
      setController(instance)
    }).catch(()=>{ if (!cancelled) error() })
    return ()=>{ cancelled=true; instance?.destroy() }
  },[])
  useEffect(()=>controller?.setPins(props.pins),[controller,props.pins])
  useEffect(()=>controller?.setRoute(props.route ?? []),[controller,props.route])
  useEffect(()=>controller?.locate(props.location ?? null,props.draggable ? point=>pick(point) : undefined),
    [controller,props.location,props.draggable])
  return <div ref={container} className={props.className} style={{width:'100%',height:'100%'}} />
}

