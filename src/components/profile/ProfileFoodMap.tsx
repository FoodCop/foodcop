'use client';

import { useEffect, useRef, useState } from 'react';
import { Globe2, LocateFixed, MapPin } from 'lucide-react';
import FreeMapView from '@/components/maps/FreeMapView';
import type { FreeMap } from '@/lib/maps/freeMap';
import { MapUnavailable } from '@/components/maps/MapUnavailable';


export interface ProfileMapPlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  category?: string;
}

interface ProfileFoodMapProps {
  places: ProfileMapPlace[];
  onSelect?: (id: string) => void;
  /** Shows an "Add a place" CTA in the empty state - omitted for a
   * read-only (someone else's) profile view. */
  onAdd?: () => void;
}

// Colours of the "world view" (client reference: a flat light-blue/grey world
// map with dark dots). Kept when zoomed in so it feels like the same map.
const WATER = '#e6eef8';
const LAND = '#d7d7d4';
const DOT = '#1d4a5c';

const WORLD_CENTER = { lat:20, lng:10 };
const worldZoom = (width:number) => Math.log2(Math.max(1,width)/512);

export default function ProfileFoodMap({ places, onSelect, onAdd }: ProfileFoodMapProps) {
  const controller = useRef<FreeMap | null>(null);
  const [mapsFailed,setMapsFailed] = useState(false);
  const [ready,setReady] = useState(false);

  function showWorld() {
    const map = controller.current?.map;
    if (map) map.jumpTo({center:WORLD_CENTER,zoom:worldZoom(map.getContainer().clientWidth)});
  }
  function showMyPlaces() {
    const instance = controller.current;
    if (!instance || !places.length) return;
    if (places.length === 1) instance.map.jumpTo({center:places[0],zoom:12});
    else instance.fit(places,{top:56,right:54,bottom:72,left:24});
  }
  function setup(instance:FreeMap) {
    controller.current = instance;
    const {map} = instance;
    map.setRenderWorldCopies(false);
    map.cooperativeGestures.enable();
    const zoom = map.getContainer().querySelector('.maplibregl-ctrl-top-right');
    if (zoom instanceof HTMLElement) zoom.style.top = '52px';
    const styles = map.getStyle().layers.filter(layer =>
      layer.id !== 'numbers' && layer.id !== 'dots' && layer.id !== 'route');
    const background = styles.find(layer=>layer.type==='background');
    const water = styles.find(layer=>layer.type==='fill' && /water/i.test(layer.id));
    let detailed: boolean | undefined;
    const styleWorld = () => {
      const next = map.getZoom() >= 4;
      if (next === detailed) return;
      detailed = next;
      for (const layer of styles) {
        if (layer === background || layer === water) continue;
        map.setLayoutProperty(layer.id,'visibility',next ? layer.layout?.visibility ?? 'visible' : 'none');
      }
      if (background) map.setPaintProperty(background.id,'background-color',LAND);
      if (water) map.setPaintProperty(water.id,'fill-color',WATER);
    };
    map.on('zoomend',styleWorld);
    showWorld();
    styleWorld();
    setMapsFailed(false);
    setReady(true);
  }

  useEffect(()=>{
    const instance = controller.current;
    if (!instance || !ready) return;
    const markers = places.map(place=>{
      const element = document.createElement('button');
      element.type = 'button';
      element.title = place.name;
      element.setAttribute('aria-label',place.name);
      Object.assign(element.style,{width:'12px',height:'12px',padding:'0',border:'1.5px solid white',
        borderRadius:'50%',background:DOT,cursor:'pointer'});
      element.onclick = () => onSelect?.(place.id);
      return instance.addMarker(place,{element});
    });
    return ()=>markers.forEach(marker=>marker.remove());
  },[places,ready,onSelect]);

  return (
    <div className="fz-world-map fz-profile-map">
      <div className="fz-world-map__canvas" style={{position:'relative'}}>
        <div style={{position:'absolute',inset:0}}>
          <FreeMapView initialCenter={WORLD_CENTER} geoapifyCredit={false} pins={[]} onSelect={()=>{}}
            onReady={setup} onError={()=>setMapsFailed(true)} />
        </div>
      </div>
      {mapsFailed && <MapUnavailable />}

      {places.length > 0 ? (
        <div className="fz-world-map__controls">
          <button type="button" className="fz-world-map__btn" onClick={showWorld}>
            <Globe2 size={14} /> World
          </button>
          <button type="button" className="fz-world-map__btn" onClick={showMyPlaces}>
            <LocateFixed size={14} /> My places
          </button>
        </div>
      ) : (
        <div className="fz-world-map__empty">
          <MapPin size={16} />
          <span>No places pinned yet</span>
          {onAdd && (
            <button type="button" className="fz-world-map__add" onClick={onAdd}>
              + Add a place
            </button>
          )}
        </div>
      )}

      {places.length > 0 && (
        <div className="fz-world-map__count">
          <span className="fz-world-map__dot" aria-hidden="true" />
          {places.length} {places.length === 1 ? 'place' : 'places'}
        </div>
      )}
    </div>
  );
}
