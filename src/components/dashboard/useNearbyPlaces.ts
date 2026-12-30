'use client';

import {compareDiscovery,rankRestaurant,type DiscoveryTaste} from '@/lib/recommendation/restaurantRanking';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getNearbyRestaurants, type NearbyRestaurant } from '@/lib/services/recommendationService';
import { RestaurantService, type FuzoRestaurantLink } from '@/lib/services/restaurantService';
import { getOpenStatus, type OpenStatus } from '@/lib/restaurant/hours';
import { directionsUrl, mapUrl } from '@/lib/maps/placeLinks';
import { directoryImage, directoryPlaces, branchIndex } from '@/lib/services/restaurantDirectory';
import { CommunityPlacesService } from '@/lib/services/communityPlacesService';

// Restaurants for the dashboard rows: FUZO restaurant accounts (their own map
// location) straight away, plus Geoapify Places near the user once they ask
// (showNearby), because each Geoapify search costs money. A FUZO restaurant opens
// its FUZO profile; a plain Geoapify place opens on Scout, centred with its popup.
//
// Location: the browser's GPS if allowed, otherwise the user's saved home
// area (Settings > Profile), otherwise "unavailable" with a way to fix it.

export type DashPlace = {
  key: string;
  cuisines:string[];
  reviews:number;
  name: string;
  image?: string;
  illustrative?: boolean;
  directoryStatus?: OpenStatus|null;
  rating: number | null;
  distanceMeters: number;
  vicinity: string;
  matchesTaste: boolean;
  /** Tapping the card: Scout centred on the place with its pop-up (FUZO profile if it has no map position). */
  href: string;
  external: boolean;
  /** Scout with the route from the user's location - the card's Directions button. */
  directionsHref: string | null;
  fuzo?: { status: OpenStatus | null; offer: string | null; reviewCount: number };
};

export type LocationState =
  | { status: 'locating' }
  | {
      status: 'ready';
      /** gps = this device's location, home = saved home area, picked = chosen on the map. */
      source: 'gps' | 'home' | 'picked';
      lat: number;
      lng: number;
      /** GPS accuracy in metres (large = a rough, network-based fix). */
      accuracy?: number;
      /** Address of a map-picked spot. */
      label?: string;
    }
  | { status: 'unavailable' };

// A spot picked on the map is kept for this browser session, so moving
// around the app doesn't snap back to a wrong GPS fix.
const PICKED_KEY = 'fz-dash-picked-location';
function readPicked(): { lat: number; lng: number; label?: string } | null {
  try {
    const raw = window.sessionStorage.getItem(PICKED_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    return typeof v?.lat === 'number' && typeof v?.lng === 'number' ? v : null;
  } catch {
    return null;
  }
}
function writePicked(v: { lat: number; lng: number; label?: string } | null) {
  try {
    if (v) window.sessionStorage.setItem(PICKED_KEY, JSON.stringify(v));
    else window.sessionStorage.removeItem(PICKED_KEY);
  } catch {
    // storage unavailable - the choice just won't survive navigation
  }
}

type Options = {
  enabled: boolean;
  taste: DiscoveryTaste;
  radiusKm: number;
  hiddenGems: boolean;
  luxury?: number;
};

/** Open the place on FUZO's own map (Scout), centred with its popup open. */
const scoutUrl = (p: NearbyRestaurant) => {
  const q = new URLSearchParams({ name: p.name });
  q.set('listing',p.listingId);
  if (typeof p.lat === 'number' && typeof p.lng === 'number') {
    q.set('lat', String(p.lat));
    q.set('lng', String(p.lng));
  }
  return `/scout?${q.toString()}`;
};

function haversine(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** The user's saved home coordinates (owner-only view), if any. */
async function homeCoords(): Promise<{ lat: number; lng: number } | null> {
  const supabase = createClient();
  if (!supabase) return null;
  const { data } = await supabase.from('my_private_profile').select('lat, lng').maybeSingle();
  return typeof data?.lat === 'number' && typeof data?.lng === 'number' ? { lat: data.lat, lng: data.lng } : null;
}

export function useNearbyPlaces({ enabled, taste, radiusKm, hiddenGems, luxury }: Options) {
  const [loc, setLoc] = useState<LocationState>({ status: 'locating' });
  const [places, setPlaces] = useState<DashPlace[] | null>(null);

  // A spot picked on the map this session wins; otherwise GPS, and if that's
  // refused/unavailable, the saved home area. `precise` = a fresh,
  // high-accuracy fix (the "Use my current location" button).
  const locate = useCallback((precise = false) => {
    const picked = precise ? null : readPicked();
    if (picked) {
      // Async like the GPS path (locate runs inside the mount effect).
      Promise.resolve().then(() => setLoc({ status: 'ready', source: 'picked', ...picked }));
      return;
    }
    const fallback = () =>
      homeCoords().then((home) => setLoc(home ? { status: 'ready', source: 'home', ...home } : { status: 'unavailable' }));
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      fallback();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        setLoc({ status: 'ready', source: 'gps', lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      () => fallback(),
      precise ? { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 } : { timeout: 10000, maximumAge: 5 * 60 * 1000 },
    );
  }, []);

  /** "Use my current location" - forgets a picked spot and asks the device again, precisely. */
  const retryGps = useCallback(() => {
    writePicked(null);
    setLoc({ status: 'locating' });
    setPlaces(null);
    locate(true);
  }, [locate]);

  /** A spot chosen on the map. */
  const setPickedLocation = useCallback((lat: number, lng: number, label?: string) => {
    writePicked({ lat, lng, label });
    setPlaces(null);
    setLoc({ status: 'ready', source: 'picked', lat, lng, label });
  }, []);

  /** The saved home area (Settings > Profile). Resolves false if none is saved. */
  const chooseHomeArea = useCallback(async () => {
    const home = await homeCoords();
    if (!home) return false;
    writePicked(null);
    setPlaces(null);
    setLoc({ status: 'ready', source: 'home', ...home });
    return true;
  }, []);

  useEffect(() => {
    if (enabled) locate();
    // Locate once when ready - re-prompting on every render would be hostile.
  }, [enabled, locate]);

  // Geoapify results: the location they were asked for, so a new location goes back to FUZO only.
  const hereKey = loc.status === 'ready' ? `${loc.lat},${loc.lng}` : '';
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const nearbyOn = askedFor !== null && askedFor === hereKey;
  const [nearbyError, setNearbyError] = useState<string | null>(null);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const showNearby = useCallback(() => {
    setNearbyError(null);
    setNearbyLoading(true);
    setAskedFor(hereKey);
  }, [hereKey]);

  // Fetch + merge whenever we have a location.
  useEffect(() => {
    if (loc.status !== 'ready') return;
    let cancelled = false;
    const here = { lat: loc.lat, lng: loc.lng };
    (async () => {
      const [answer, fuzoArea, community, directory] = await Promise.all([
        nearbyOn ? getNearbyRestaurants(here.lat, here.lng, undefined, { radiusKm, hiddenGems, luxury }) : Promise.resolve({ restaurants: [] as NearbyRestaurant[], error: undefined, code: undefined }),
        RestaurantService.listInArea(here, radiusKm * 1000),
        CommunityPlacesService.listInArea(here,radiusKm*1000),
        directoryPlaces(here,radiusKm*1000),
      ]);
      if (cancelled) return;
      if (nearbyOn) {
        setNearbyLoading(false);
        if (answer.error) {
          setNearbyError(answer.error);
          setAskedFor(null); // lets them try again
        }
      }

      const fromFuzo = (r: FuzoRestaurantLink): DashPlace => ({
        key: `fuzo-rest-${r.restaurantId}`, cuisines:r.cuisines,reviews:r.reviewCount,
        name: r.name,
        image: r.bannerUrl || r.avatarUrl || undefined,
        rating: r.reviewCount > 0 ? r.average : null,
        distanceMeters: (r.lat != null && r.lng != null ? haversine(here, { lat: r.lat, lng: r.lng }) : Infinity),
        vicinity: r.address || r.cuisines.join(' · '),
        matchesTaste:false,
        href:
          mapUrl({ name: r.name, placeId: r.placeId ?? undefined, lat: r.lat, lng: r.lng, restaurantId: r.restaurantId }) ??
          `/profile/${r.restaurantId}`,
        external: false,
        directionsHref: directionsUrl({ name: r.name, placeId: r.placeId ?? undefined, lat: r.lat, lng: r.lng }),
        fuzo: { status: getOpenStatus(r.hours, r.timezone), offer: r.offerTitle, reviewCount: r.reviewCount },
      });

      const duplicate=branchIndex();
      directory.forEach(duplicate);
      const local=(fuzoArea.data??[]).filter(r=>r.lat!=null && r.lng!=null &&
        !duplicate({name:r.name,lat:r.lat,lng:r.lng,address:r.address}));
      const merged=local.map(fromFuzo).filter(p=>p.distanceMeters<=radiusKm*1000);
      const byId=new Map(directory.map(p=>[p.id,p]));
      const listings = [...directory,...community.map(p=>({...p,id:'community-'+p.id}))];
      const cuisines=new Map(listings.map(p=>[p.id,p.cuisines]));
      const candidates: NearbyRestaurant[] = listings.map(p=>({
        listingId:p.id,name:p.name,lat:p.lat,lng:p.lng,vicinity:p.address || '',
        distanceMeters:haversine(here,p),
        matchesTaste:false,
      })).filter(p=>p.distanceMeters<=radiusKm*1000);
      for (const g of [...candidates,...answer.restaurants]) {
        if (g.lat == null || g.lng == null) continue;
        const point = {lat:g.lat,lng:g.lng};
        const candidate = {...point,name:g.name,address:g.vicinity};
        const entry=byId.get(g.listingId);
        if(!entry && duplicate(candidate))continue;
        merged.push({
          cuisines:cuisines.get(g.listingId)??[],reviews:entry?.review_count??0,
          key:g.listingId,name:g.name,image:entry?directoryImage(entry):g.image,
          illustrative:entry && !entry.photos.length,
          directoryStatus:entry && getOpenStatus(entry.hours,'America/Toronto'),rating:entry?.rating ?? g.rating ?? null,
          distanceMeters:g.distanceMeters,vicinity:g.vicinity,matchesTaste:g.matchesTaste,
          href:scoutUrl(g),external:false,directionsHref:directionsUrl({name:g.name,...point}),
        });
      }

      setPlaces(merged);
    })();
    return () => {
      cancelled = true;
    };
  }, [loc, radiusKm, hiddenGems, luxury, nearbyOn]);

  const recommended=useMemo(()=>places?.map(p=>({
    ...p,id:p.key,...rankRestaurant({
      ...p,id:p.key,open:(p.fuzo?.status??p.directoryStatus)?.isOpen,
    },taste),
  })).sort(compareDiscovery)??null,[places,taste]);
  const trending=useMemo(()=>recommended?.filter(p=>p.momentum>0)
    .sort((a,b)=>b.momentum-a.momentum || a.distanceMeters-b.distanceMeters || a.id.localeCompare(b.id))??[],[recommended]);
  const nearest = useMemo(() => (places ? [...places].sort((a, b) => a.distanceMeters - b.distanceMeters) : null), [places]);

  return { loc, recommended, trending, nearest, retryGps, setPickedLocation, chooseHomeArea, nearbyOn, nearbyLoading, nearbyError, showNearby };
}
