'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { TravelMode } from '@/lib/services/placesService';
import type { FreeMap } from '@/lib/maps/freeMap';
import { geoQuery } from '@/lib/maps/geoClient';
import type { Marker } from 'maplibre-gl';
import type { ScoutPlace } from '@/types/scout';

// Directions on Scout, like Google Maps (this replaced the old Route Planner):
// From (your location by default, or any searched place) -> To (a place),
// Car / Bike / Walk, the route drawn on FUZO's map, trip summary + steps, and
// "Food along the way" - restaurants close to the route line.
// Opened by /scout?...&dir=1 (Directions buttons on Home, My Plate, place
// pages), the place popup's Directions, or the arrow button by Scout's search.

export type DirTarget = { name: string; lat?: number; lng?: number; placeId?: string };
export type DirFrom =
  | { kind: 'gps' }
  /** A spot pinned on the map. */
  | { kind: 'point'; name: string; lat: number; lng: number };

/** Choosing From / To by moving the map under a centre pin. */
export type PickState = { which: 'from' | 'to'; address: string | null; loading: boolean };
export type LatLng = { lat: number; lng: number };

export type DirStep = { text: string; maneuver: string; distance: string; meters: number; end?: LatLng };
export type DirRoute = { duration: string; distance: string; seconds: number; meters: number; steps: DirStep[]; path: LatLng[] };

export type DirStatus =
  | { status: 'idle' }
  | { status: 'pick' }
  | { status: 'locating' }
  | { status: 'no-location'; denied: boolean }
  | { status: 'routing' }
  | { status: 'error'; message: string }
  | { status: 'ready'; route: DirRoute };

export type AlongStatus = { status: 'off' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; places: ScoutPlace[] };

function fitRoute(controller: FreeMap, path: LatLng[]) {
  const phone = window.innerWidth < 768;
  const height = controller.map.getContainer().clientHeight;
  const sheet = document.querySelector<HTMLElement>('.scout-dir')?.offsetHeight ?? 330;
  controller.fit(path, phone
    ? { top: Math.min(150, height * .25), right: 40, bottom: Math.min(sheet + 24, height * .6), left: 40 }
    : { top: 160, right: 90, bottom: 60, left: 450 });
}
const distance = (meters:number) => meters < 1000 ? Math.round(meters)+' m' : (meters/1000).toFixed(1)+' km';

const MODE_LABEL: Record<TravelMode, string> = { DRIVE: 'car', TWO_WHEELER: 'bike', WALK: 'walking' };

type Result = { key: string; route?: DirRoute; error?: string };

export function useScoutDirections(mapRef: RefObject<FreeMap | null>, isMapReady: boolean) {
  const [open, setOpen] = useState(false);
  const [target, setTargetState] = useState<DirTarget | null>(null);
  const [from, setFromState] = useState<DirFrom>({ kind: 'gps' });
  const [mode, setMode] = useState<TravelMode>('DRIVE');
  const [gps, setGps] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState<'idle' | 'locating' | 'denied' | 'unavailable'>('idle');
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [alongWay, setAlongWay] = useState(false);
  const [pick, setPick] = useState<PickState | null>(null);
  const overlays = useRef<Marker[]>([]);
  const lastPath = useRef<LatLng[]>([]);
  // The route's start dot - hidden while navigating (the live "you" dot takes over).
  const startDot = useRef<Marker | null>(null);
  // While navigating the map follows the user, so a reroute mustn't zoom out to the whole trip.
  const navigating = useRef(false);

  const clearDrawing = useCallback(() => {
    overlays.current.forEach((o) => o.remove());
    overlays.current = [];
    lastPath.current = [];
    startDot.current = null;
    mapRef.current?.setRoute([]);
  }, [mapRef]);

  const locate = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setLocating('unavailable');
      return;
    }
    setLocating('locating');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setGps({ lat: p.coords.latitude, lng: p.coords.longitude });
        setLocating('idle');
      },
      (err) => setLocating(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  }, []);

  /** Directions to a place, from your location (Directions buttons / place popup). */
  const start = useCallback(
    (t: DirTarget) => {
      setOpen(true);
      setTargetState(t);
      setFromState({ kind: 'gps' });
      if (!gps) locate();
    },
    [gps, locate],
  );

  /** The panel with no destination yet (the arrow button by Scout's search). */
  const openPlanner = useCallback(() => {
    clearDrawing();
    setOpen(true);
    setTargetState(null);
    setFromState({ kind: 'gps' });
    if (!gps) locate();
  }, [gps, locate, clearDrawing]);

  const setTarget = useCallback((t: DirTarget) => setTargetState(t), []);

  const setFrom = useCallback(
    (f: DirFrom) => {
      setFromState(f);
      if (f.kind === 'gps' && !gps) locate();
    },
    [gps, locate],
  );

  const close = useCallback(() => {
    clearDrawing();
    setOpen(false);
    setTargetState(null);
    setAlongWay(false);
  }, [clearDrawing]);

  /** Re-fit the route (after the panel folds or unfolds). */
  const refit = useCallback(() => {
    if (mapRef.current && lastPath.current.length) fitRoute(mapRef.current, lastPath.current);
  }, [mapRef]);

  /** Navigation went off route: plan again from where the user is now. */
  const rerouteFrom = useCallback((pos: LatLng) => {
    setFromState({ kind: 'gps' });
    setGps(pos);
  }, []);

  const setNavigating = useCallback(
    (on: boolean) => {
      navigating.current = on;
      if (on) startDot.current?.remove();
      else if (mapRef.current) startDot.current?.addTo(mapRef.current.map);
    },
    [mapRef],
  );

  // ---- Choose on map: the user moves the map under a fixed centre pin ----
  const reverseGeocode = useCallback(async (p: LatLng): Promise<string | null> => {
    try {
      return (await geoQuery({action:'reverse',point:p}))[0]?.address ?? null;
    } catch {
      return null;
    }
  }, []);
  const centre = useCallback((): LatLng | null => {
    const c = mapRef.current?.map.getCenter();
    return c ? { lat: c.lat, lng: c.lng } : null;
  }, [mapRef]);

  const startPick = useCallback((which: 'from' | 'to') => setPick({ which, address: null, loading: true }), []);
  const cancelPick = useCallback(() => setPick(null), []);

  /** Use the spot under the pin as the start or the destination. */
  const confirmPick = useCallback(async () => {
    if (!pick) return;
    const p = centre();
    if (!p) return;
    const name = pick.address || (await reverseGeocode(p)) || `Pinned spot (${p.lat.toFixed(4)}, ${p.lng.toFixed(4)})`;
    if (pick.which === 'from') setFromState({ kind: 'point', name, lat: p.lat, lng: p.lng });
    else setTargetState({ name, lat: p.lat, lng: p.lng });
    setPick(null);
  }, [pick, centre, reverseGeocode]);

  // While picking: show the address under the pin each time the map settles,
  // and a tap on the map moves the pin there.
  const picking = !!pick;
  useEffect(() => {
    const map = mapRef.current?.map;
    if (!picking || !map) return;
    let sequence = 0;
    const update = () => {
      const p = centre();
      if (!p) return;
      const id = ++sequence;
      setPick((cur) => (cur ? { ...cur, address:null, loading: true } : cur));
      reverseGeocode(p).then((address) => {
        if (id === sequence) setPick((cur) => (cur ? { ...cur, address, loading: false } : cur));
      });
    };
    const idle = map.on('moveend', update);
    const click = map.on('click', (e) => map.panTo(e.lngLat));
    const first = window.setTimeout(update, 0); // the address for where the map already is
    return () => {
      window.clearTimeout(first);
      idle.unsubscribe();
      click.unsubscribe();
      sequence++;
    };
  }, [picking, mapRef, centre, reverseGeocode]);

  const retry = useCallback(() => {
    if (from.kind === 'gps' && !gps) locate();
    else setAttempt((a) => a + 1);
  }, [from.kind, gps, locate]);

  const originParam = from.kind === 'gps' ? gps : {lat:from.lat,lng:from.lng};
  const destParam = target?.lat != null && target.lng != null ? {lat:target.lat,lng:target.lng} : null;
  const key =
    open && originParam && destParam ? `${mode}|${JSON.stringify(originParam)}|${JSON.stringify(destParam)}|${attempt}` : null;

  // Latest trip values for the fetch effect, which re-runs only when `key` changes.
  const trip = useRef({ originParam, destParam, target, from, mode });
  useEffect(() => {
    trip.current = { originParam, destParam, target, from, mode };
  });

  // Fetch + draw the route whenever the trip (mode, from, to) changes.
  useEffect(() => {
    if (!key || !isMapReady) return;
    const { originParam: o, destParam: d, target: t, mode: m } = trip.current;
    if (!o || !d || !t) return;
    let cancelled = false;

    const abort = new AbortController();
    const controller = mapRef.current;
    if (!controller) return;
    if (!navigating.current) clearDrawing();
    geoQuery({ action:'route', start:o, end:d, mode:m === 'WALK' ? 'walk' : m === 'TWO_WHEELER' ? 'scooter' : 'drive' }, abort.signal).then(data => {
      if (cancelled) return;
      const {path,seconds,meters} = data;
      const minutes = Math.max(1,Math.round(seconds / 60));
      const route: DirRoute = {
        distance:distance(meters), meters, seconds, path,
        duration: minutes < 60 ? minutes+' min' : Math.floor(minutes/60)+' h '+minutes%60+' min',
        steps:data.steps.map(step=>({...step,distance:distance(step.meters)})),
      };
      clearDrawing();
      controller.setRoute(path);
      lastPath.current = path;
      startDot.current = controller.addMarker(path[0],{color:'#2f7de1'});
      if (navigating.current) startDot.current.remove();
      overlays.current = [startDot.current,controller.addMarker(path[path.length-1],{color:'#df4535'})];
      if (!navigating.current) fitRoute(controller,path);
      setResult({key,route});
    }).catch(() => {
      if (!cancelled) setResult({key,error:'No '+MODE_LABEL[m]+' route available to '+t.name+'. Try another travel mode or open external directions.'});
    });
    return () => { cancelled=true; abort.abort(); };
  }, [key, isMapReady, mapRef, clearDrawing]);

  useEffect(() => {
    if (!open || !target) clearDrawing();
  }, [open, target, clearDrawing]);

  let status: DirStatus;
  if (!open) status = { status: 'idle' };
  else if (!target) status = { status: 'pick' };
  else if (from.kind === 'gps' && !gps) {
    status = locating === 'denied' || locating === 'unavailable' ? { status: 'no-location', denied: locating === 'denied' } : { status: 'locating' };
  } else if (!key) status = {status:'error',message:'Choose a destination on the map.'};
  else if (!result || result.key !== key) status = { status: 'routing' };
  else if (result.error || !result.route) status = { status: 'error', message: result.error || 'Could not find a route.' };
  else status = { status: 'ready', route: result.route };

  return {
    open,
    target,
    from,
    gps,
    mode,
    setMode,
    status,
    alongWay,
    setAlongWay,
    start,
    openPlanner,
    setTarget,
    setFrom,
    close,
    retry,
    refit,
    rerouteFrom,
    setNavigating,
    pick,
    startPick,
    cancelPick,
    confirmPick,
  };
}
