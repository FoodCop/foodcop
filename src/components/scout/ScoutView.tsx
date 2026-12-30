'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Search, X, RefreshCw, Navigation, Locate, MapPin, Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import FreeMapView from '@/components/maps/FreeMapView';
import type { FreeMap, Point, Pin } from '@/lib/maps/freeMap';
import { currentLocation } from '@/lib/maps/freeMap';
import { geoQuery } from '@/lib/maps/geoClient';
import type { Venue } from '@/lib/maps/geoProvider';
import { usePlaceSearch } from './usePlaceSearch';
import { getDistanceToPolyline } from '@/lib/scout/geometryUtils';
import { PlateService } from '@/lib/services/plateService';
import { normalizeItemForPlateSave } from '@/lib/services/savedItems';
import {useRestaurantTaste} from '@/lib/hooks/useRestaurantTaste';
import {rankRestaurant} from '@/lib/recommendation/restaurantRanking';
import { useAuth } from '../auth/AuthProvider';
import ShareSheet, { type SharePayload } from '../share/ShareSheet';
import type { AppItem } from '@/types/appItem';
import type { ScoutPlace, ScoutFilter } from '@/types/scout';
import { withoutGoogleLink } from '@/lib/google/photos';
import { MapUnavailable } from '@/components/maps/MapUnavailable';
import {
  toSavedScoutPlace,
  sortPlaces,
  filterPlaces,
  chipSort,
  shouldApplyLatestRequest,
  getDistanceInMeters,
} from '@/lib/scout/scoutLogic';
import { ScoutDiscoveryPanel } from './ScoutDiscoveryPanel';
import { ScoutPlaceModal } from './ScoutPlaceModal';
import { CommunityPlacesService, websiteHref, type CommunityPlace } from '@/lib/services/communityPlacesService';
import { ScoutDirectionsPanel } from './ScoutDirectionsPanel';
import { useScoutDirections, type DirRoute } from './useScoutDirections';
import { useScoutNavigation } from './useScoutNavigation';
import { ScoutNavigation } from './ScoutNavigation';
import { ScoutPickOverlay } from './ScoutPickOverlay';
import { googleDirectionsUrl } from '@/lib/maps/placeLinks';
import { ScoutAddPinModal } from './ScoutAddPinModal';
import { ActivityEventService } from '@/lib/services/activityEventService';
import { RestaurantService, type FuzoRestaurantLink } from '@/lib/services/restaurantService';
import { getOpenStatus, hasAnyHours } from '@/lib/restaurant/hours';
import { buildPinElement, groupPlaces } from '@/lib/scout/mapPins';

import { directoryImage, directoryHours, type DirectoryEntry, directoryPlaces, matchesQuery, branchIndex } from '@/lib/services/restaurantDirectory';

const TORONTO = {lat:43.6532,lng:-79.3832};
const EMPTY_PINS: Pin[] = [];
type SearchPage = { point:Point; radius:number; name?:string; offset:number };

function nearbyPlace(venue:Venue): ScoutPlace {
  return {...venue, markerSource:'nearby', cat:'Restaurant', rating:0, reviews:0, phone:'',
    website:'', vibe:[], img:'', timings:{}, menu:[], userReviews:[], photos:[]};
}

export default function ScoutView() {
  const { user } = useAuth();

  // --- State ---
  const [mainMapPlaces, setMainMapPlaces] = useState<ScoutPlace[]>([]);
  const [communitySnapPlaces, setCommunitySnapPlaces] = useState<ScoutPlace[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState<ScoutPlace | null>(null);
  const [modalTab, setModalTab] = useState('overview');
  const [isMapReady, setIsMapReady] = useState(false);
  // Current zoom - pins regroup as it changes.
  const [mapZoom, setMapZoom] = useState(13);
  const [savedPlaceIds, setSavedPlaceIds] = useState<Set<string>>(new Set());
  // The user's saved places, rebuilt from saved_items metadata (so "Saved"
  // shows all of them, even ones outside the current search area).
  const [savedPlaces, setSavedPlaces] = useState<ScoutPlace[]>([]);
  // Legend filter: which group the list + map show. Tapping the active one again = all.
  const [sourceView, setSourceView] = useState<'all' | 'nearby' | 'fuzo' | 'saved'>('all');
  // Bumped to open the mobile list sheet when a legend item is tapped.
  const [panelOpenSignal, setPanelOpenSignal] = useState(0);
  // Deep link from the dashboard: open this place once its area has loaded.
  const [pendingPlace, setPendingPlace] = useState<{ listingId?: string; placeId?: string; restaurantId?: string; name: string; lat: number; lng: number } | null>(null);
  const [sharing, setSharing] = useState<SharePayload | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);

  const [isAddPinModalOpen, setIsAddPinModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [filter, setFilter] = useState<ScoutFilter>({
    type: 'all',
    rating: 0,
    openNow: false,
    maxDistance: 5000,
    sortBy: 'match'
  });
  const [isPinningMode, setIsPinningMode] = useState(false);
  const [addPinCoords, setAddPinCoords] = useState<{ lat: number; lng: number } | undefined>();

  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [mapCenter, setMapCenter] = useState<Point>(TORONTO);

  // --- Refs ---
  const mapInstanceRef = useRef<FreeMap | null>(null);
  // In-app directions (route from the user's location, like Google Maps).
  const directions = useScoutDirections(mapInstanceRef, isMapReady);
  const startDirectionsRef = useRef(directions.start);
  useEffect(() => {
    startDirectionsRef.current = directions.start;
  }, [directions.start]);
  const picking = !!directions.pick;

  // Phones: the panel folds to one line so the whole route shows.
  const [dirCollapsed, setDirCollapsed] = useState(false);
  const toggleDirCollapsed = () => {
    setDirCollapsed((c) => !c);
    // Re-fit once the sheet has its new height.
    requestAnimationFrame(() => requestAnimationFrame(directions.refit));
  };

  // In-app turn-by-turn (Directions' Start). Keeps the last ready route so the
  // banner doesn't blank while a reroute is being fetched.
  const readyRoute = directions.status.status === 'ready' ? directions.status.route : null;
  const [navRoute, setNavRoute] = useState<DirRoute | null>(null);
  if (readyRoute && readyRoute !== navRoute) setNavRoute(readyRoute);
  const nav = useScoutNavigation({
    route: navRoute,
    mapRef: mapInstanceRef,
    destName: directions.target?.name ?? 'your destination',
    onReroute: directions.rerouteFrom,
  });
  const startNav = () => {
    directions.setNavigating(true);
    nav.start();
  };
  // Start from a chosen place: navigation needs the user's own position, so
  // switch From to "Your location" and start once that route is ready.
  const pendingNav = useRef(false);
  const onStartDirections = () => {
    if (directions.from.kind !== 'gps') {
      pendingNav.current = true;
      directions.setFrom({ kind: 'gps' });
    } else startNav();
  };
  const routeReadyFromGps = directions.status.status === 'ready' && directions.from.kind === 'gps';
  const startDirectionsNav = useRef(startNav);
  useEffect(() => {
    startDirectionsNav.current = startNav;
  });
  useEffect(() => {
    if (pendingNav.current && routeReadyFromGps) {
      pendingNav.current = false;
      startDirectionsNav.current();
    }
  }, [routeReadyFromGps]);
  const exitNav = () => {
    nav.stop();
    directions.setNavigating(false);
    requestAnimationFrame(directions.refit);
  };

  const closeDirections = () => {
    if (nav.active) exitNav();
    setDirCollapsed(false);
    directions.close();
    // Drop dir=1 so a refresh doesn't reopen it.
    const url = new URL(window.location.href);
    if (url.searchParams.has('dir')) {
      url.searchParams.delete('dir');
      window.history.replaceState(window.history.state, '', url.toString());
    }
  };
  const requestSeq = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const lookup = usePlaceSearch(mapCenter);

  const showActionToast = useCallback((message: string) => {
    setActionToast(message);
    setTimeout(() => setActionToast(null), 3000);
  }, []);

  const [mapsFailed,setMapsFailed] = useState(false);
  const [searched,setSearched] = useState<(Point & {radius:number}) | null>(null);
  const [viewCenter,setViewCenter] = useState<Point | null>(null);
  const [nextPage,setNextPage] = useState<SearchPage | null>(null);
  const [isLoadingMore,setIsLoadingMore] = useState(false);
  const [localQuery,setLocalQuery] = useState('');
  const applyMapCentre = useCallback((controller:FreeMap) => {
    const {lat,lng} = controller.map.getCenter().wrap();
    const point = {lat,lng};
    setMapCenter(point);
    setViewCenter(point);
    return point;
  },[]);

  async function requestPage(page:SearchPage) {
    const seq = ++requestSeq.current;
    setIsLoading(!page.offset);
    setIsLoadingMore(!!page.offset);
    try {
      const matches = await geoQuery({action:'nearby',...page});
      if (!shouldApplyLatestRequest(mounted,seq,requestSeq)) return;
      setSearched({...page.point,radius:page.radius});
      setMainMapPlaces(old => {
        const all = new Map((page.offset ? old : []).map(p=>[p.id,p]));
        matches.forEach(p=>all.set(p.id,nearbyPlace(p)));
        return [...all.values()];
      });
      setNextPage(matches.length === 20 ? {...page,offset:page.offset+20} : null);
    } catch {
      if (shouldApplyLatestRequest(mounted,seq,requestSeq)) showActionToast('Nearby search unavailable. Showing local places.');
    } finally {
      if (shouldApplyLatestRequest(mounted,seq,requestSeq)) {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    }
  }
  function fetchPlaces(controller:FreeMap, query?:string) {
    const point = applyMapCentre(controller);
    setNextPage(null);
    setLocalQuery(query?.trim() || '');
    void requestPage({point,radius:filter.maxDistance,name:query?.trim(),offset:0});
  }

  // --- Data Fetching: Source B (Community FUZO Pins) ---
  // Community pins (fuzo_locations) inside the current search area - not a
  // random global 50. No invented ratings: a pin only carries what its author saved.
  const fuzoSeq = useRef(0);
  const loadFuzo = useCallback(async () => {
    const seq = ++fuzoSeq.current;
    const supabase = createClient();
    if (!supabase || !mapCenter) return;
    const radius = filter.maxDistance;
    const dLat = radius / 111320;
    const dLng = radius / (111320 * Math.max(0.01, Math.cos((mapCenter.lat * Math.PI) / 180)));
    const { data } = await supabase
      .from('fuzo_locations')
      .select('*')
      .gte('latitude', mapCenter.lat - dLat)
      .lte('latitude', mapCenter.lat + dLat)
      .gte('longitude', mapCenter.lng - dLng)
      .lte('longitude', mapCenter.lng + dLng)
      .order('created_at', { ascending: false })
      .limit(200);
    if (data && mounted.current && seq === fuzoSeq.current) {
      setCommunitySnapPlaces(data.map((row, i) => ({
        id: `fuzo-${row.id || i}`,
        placeId: row.place_id || undefined,
        markerSource: 'fuzo' as const,
        name: row.location_name || row.restaurant_name || 'FUZO Discovery',
        cat: row.cuisine || 'Community pin',
        rating: Number(row.rating) > 0 ? Number(row.rating) : 0,
        reviews: 0,
        address: row.address || '',
        phone: '',
        website: '',
        img: row.photos?.[0] || '',
        lat: Number(row.latitude),
        lng: Number(row.longitude),
        vibe: row.tags || [],
        timings: {},
        menu: [],
        userReviews: [],
        photos: row.photos || []
      })));
    }
  }, [mapCenter, filter.maxDistance]);

  // ── A: FUZO restaurants with their own map location in the search area ──
  // Shown even when Google doesn't return them (or they aren't on Google).
  const [areaRestaurants, setAreaRestaurants] = useState<FuzoRestaurantLink[]>([]);
  useEffect(() => {
    if (!mapCenter) return;
    let cancelled = false;
    RestaurantService.listInArea(mapCenter, filter.maxDistance).then((res) => {
      if (!cancelled) setAreaRestaurants(res.data ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [mapCenter, filter.maxDistance]);

  const restaurantPlaces = useMemo<ScoutPlace[]>(
    () =>
      areaRestaurants
        .filter((r) => r.lat != null && r.lng != null)
        .map((r) => ({
          id: `fuzo-rest-${r.restaurantId}`,
          placeId: r.placeId ?? undefined,
          markerSource: 'fuzo' as const,
          name: r.name,
          cat: r.cuisines.length ? r.cuisines.join(' · ') : 'Restaurant',
          rating: r.average,
          reviews: r.reviewCount,
          address: r.address || '',
          phone: '',
          website: '',
          img: r.bannerUrl || r.avatarUrl || '',
          lat: r.lat as number,
          lng: r.lng as number,
          ...(hasAnyHours(r.hours) ? { currentOpeningHours: { open_now: !!getOpenStatus(r.hours, r.timezone)?.isOpen } } : {}),
          vibe: [],
          timings: {},
          menu: [],
          userReviews: [],
          photos: [],
        })),
    [areaRestaurants],
  );

  useEffect(() => {
    const timer = window.setTimeout(loadFuzo,0);
    return () => window.clearTimeout(timer);
  }, [loadFuzo]);

  // ── Community-added restaurants (Create -> Restaurant -> Add a new one) ──
  const [communityAdded, setCommunityAdded] = useState<CommunityPlace[]>([]);
  useEffect(() => {
    let cancelled = false;
    if (!mapCenter) return;
    CommunityPlacesService.listInArea(mapCenter, filter.maxDistance).then((list) => {
      if (!cancelled) setCommunityAdded(list);
    });
    return () => {
      cancelled = true;
    };
  }, [mapCenter, filter.maxDistance]);
  const communityAddedPlaces = useMemo<ScoutPlace[]>(
    () =>
      communityAdded.map((c) => ({
        id: `community-${c.id}`,
        markerSource: 'fuzo' as const,
        name: c.name,
        cat: [c.category, ...c.cuisines].join(' · '),
        rating: 0,
        reviews: 0,
        address: c.address || '',
        phone: c.phone || '',
        website: c.website ? websiteHref(c.website) : '',
        img: '',
        lat: c.lat,
        lng: c.lng,
        vibe: c.businessIdentity,
        timings: {},
        menu: [],
        userReviews: [],
        photos: [],
        priceLevel: c.priceLevel ? c.priceLevel.length : undefined,
        community: c,
      })),
    [communityAdded],
  );

  const [catalogVersion,refreshCatalog]=React.useReducer((n:number)=>n+1,0);
  const [saveVersion,refreshTaste]=React.useReducer((n:number)=>n+1,0);
  const {taste,settings,ready:tasteReady}=useRestaurantTaste(user?.id,catalogVersion+saveVersion);
  const [catalog,setCatalog] = useState<{center:Point; rows:DirectoryEntry[]} | null>(null);
  const directory = catalog?.rows ?? [];
  useEffect(()=>{
    let cancelled = false;
    directoryPlaces(mapCenter,filter.maxDistance).then(rows=>{
      if (!cancelled) setCatalog({center:mapCenter,rows});
    });
    return ()=>{ cancelled=true; };
  },[mapCenter,filter.maxDistance,catalogVersion]);

  // --- Merged Places ---
  const activePlaces = useMemo(() => {
    const seen = new Set<string>();
    const merged: ScoutPlace[] = [];
    const duplicate=branchIndex();

    const addUnique = (places: ScoutPlace[], checkDistance: boolean = false) => {
      for (const p of places) {
        let distStr = '';
        let distMeters: number | undefined;
        if (mapCenter) {
          const dist = getDistanceInMeters(mapCenter.lat, mapCenter.lng, p.lat, p.lng);
          if (checkDistance && dist > filter.maxDistance) continue;
          distStr = dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km`;
          distMeters = dist;
        }
        const key = p.placeId || p.id;
        if (!seen.has(key) && !duplicate(p)) {
          seen.add(key);
          const rank=rankRestaurant({
            id:p.id,cuisines:[p.cat],distanceMeters:distMeters??Infinity,
            rating:p.rating,reviews:p.reviews,open:p.currentOpeningHours?.open_now,
          },taste);
          merged.push({...p,matchPercentage:rank.percentage,discoveryScore:rank.score,
            trending:rank.momentum>0,distanceText:distStr,distanceMeters:distMeters});
        }
      }
    };


    addUnique(directory.map(p=>({
      ...nearbyPlace(p), markerSource:'fuzo' as const,
      directoryOwner:p.owner_id,rating:p.rating??0,reviews:p.review_count??0,
      cat:(p.cuisines.join(' · ') || 'Restaurant')+(p.owner_id?'':' · Unverified'),
      img:directoryImage(p), illustrative:!p.photos.length, photos:p.photos,
      currentOpeningHours:directoryHours(p.hours),
    })),true);
    addUnique(restaurantPlaces, true);
    addUnique(communitySnapPlaces, true);
    addUnique(communityAddedPlaces, true);
    addUnique(mainMapPlaces, true);

    return sortPlaces(filterPlaces(merged, filter), chipSort(filter));
  }, [taste, directory, mainMapPlaces, restaurantPlaces, communitySnapPlaces, communityAddedPlaces, filter, mapCenter]);

  // --- FUZO restaurants on the map ---
  // Google places whose place_id is linked to a FUZO restaurant account (the
  // restaurant links it in its Dashboard) get a FUZO pin and a "View on FUZO"
  // button in the place popup. Looked up in batches, cached per place_id.
  const [fuzoByPlace, setFuzoByPlace] = useState<Map<string, FuzoRestaurantLink>>(() => new Map());
  const restaurantById = useMemo(() => new Map(areaRestaurants.map((r) => [`fuzo-rest-${r.restaurantId}`, r])), [areaRestaurants]);
  const fuzoLinkFor = useCallback(
    (place: ScoutPlace): FuzoRestaurantLink | undefined =>
      restaurantById.get(place.id) ?? (place.placeId ? fuzoByPlace.get(place.placeId) ?? areaRestaurants.find((r) => r.placeId === place.placeId) : undefined),
    [restaurantById, fuzoByPlace, areaRestaurants],
  );

  const suggestions = [
    ...activePlaces.filter(p=>searchQuery.trim() && matchesQuery(p,searchQuery))
      .map(place=>({text:place.name,point:place,place})),
    ...lookup.suggestions.map(point=>({text:point.text,point,place:null})),
  ].slice(0,5);
  const alongPlaces = useMemo(() => readyRoute && directions.alongWay
    ? activePlaces.filter(p=>getDistanceToPolyline(p,readyRoute.path)<=500) : null,
    [activePlaces,readyRoute,directions.alongWay]);
  const matches = useMemo(()=>activePlaces.filter(p=>
    matchesQuery(p,localQuery) || (p.cat+' '+String(p.vibe)).toLowerCase().includes(localQuery.toLowerCase())
  ),[activePlaces,localQuery]);

  const sourceCounts = useMemo(() => {
    const counts = { nearby: 0, fuzo: 0, saved: savedPlaces.length };
    matches.forEach(p => {
      const src = p.markerSource || 'nearby';
      if (src === 'nearby' || src === 'fuzo') counts[src]++;
    });
    return counts;
  }, [matches, savedPlaces]);

  // What the list + map show for the selected legend group.
  const shownPlaces = useMemo(() => {
    if (sourceView === 'all') return matches;
    if (sourceView === 'saved') {
      return savedPlaces.map((p) => {
        if (!mapCenter) return p;
        const dist = getDistanceInMeters(mapCenter.lat, mapCenter.lng, p.lat, p.lng);
        return { ...p, distanceMeters: dist, distanceText: dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km` };
      });
    }
    return matches.filter((p) => (p.markerSource || 'nearby') === sourceView);
  }, [sourceView, matches, savedPlaces, mapCenter]);

  const pickSource = (src: 'nearby' | 'fuzo' | 'saved') => {
    setSourceView((cur) => (cur === src ? 'all' : src));
    setPanelOpenSignal((n) => n + 1);
  };
  const checkedPlaceIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const fresh = activePlaces
      .map((p) => p.placeId)
      .filter((id): id is string => !!id && !checkedPlaceIdsRef.current.has(id));
    if (fresh.length === 0) return;
    fresh.forEach((id) => checkedPlaceIdsRef.current.add(id));
    let cancelled = false;
    RestaurantService.findByPlaceIds(fresh).then((res) => {
      if (cancelled || !res.data || res.data.size === 0) return;
      setFuzoByPlace((prev) => new Map([...prev, ...res.data!]));
    });
    return () => {
      cancelled = true;
    };
  }, [activePlaces]);

  // --- Spatial Callbacks ---
  function handleMapClick(point:Point) {
    if (isPinningMode && !directions.open) {
      setAddPinCoords(point);
      setIsAddPinModalOpen(true);
      setIsPinningMode(false);
    }
  }

  async function handleRecenterMap() {
    try {
      const pos = await currentLocation();
      const controller = mapInstanceRef.current;
      if (!controller || !mounted.current) return;
      setUserLocation(pos);
      controller.map.jumpTo({center:pos,zoom:13});
      applyMapCentre(controller);
    } catch { showActionToast('Location unavailable. Move the map to choose an area.'); }
  }

  const handleSearch = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    lookup.clear();
    const queryToUse = searchQuery;
    if (queryToUse.trim()) ActivityEventService.track({ type: 'search', metadata: { query: queryToUse.trim() } });
    if (mapInstanceRef.current && queryToUse.trim() && !activePlaces.some(p=>matchesQuery(p,queryToUse))) {
      fetchPlaces(mapInstanceRef.current, queryToUse);
    } else setLocalQuery(queryToUse.trim());
    setShowSuggestions(false);
  };

  const handlePlaceSelect = (place: ScoutPlace) => {
    setSelectedPlace(place);
    mapInstanceRef.current?.map.easeTo({
      center: {lat:place.lat,lng:place.lng}, zoom:15,
      offset: [window.innerWidth >= 768 ? 220 : 0,0],
    });
  };

  // Load which places the signed-in user has already saved, so the modal's
  // Save button can reflect real state (filled/labeled "Saved") instead of
  // always looking unsaved.
  const loadSaved = useCallback(async () => {
    const result = await PlateService.listSavedItems();
    if (!result.success || !result.data) return;
    const items = result.data.filter((i) => i.item_type === 'restaurant');
    setSavedPlaceIds(new Set(items.map((i) => i.item_id)));
    setSavedPlaces(
      items
        .map((i, idx) => {
          const m = i.metadata as Record<string, unknown>;
          const lat = Number(m.lat);
          const lng = Number(m.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          return toSavedScoutPlace(
            {
              id: i.item_id,
              name: String(m.name || m.title || 'Saved place'),
              cat: typeof m.cat === 'string' ? m.cat : 'Restaurant',
              img: withoutGoogleLink(m.image),
              lat,
              lng,
              placeId: typeof m.placeId === 'string' ? m.placeId : undefined,
              address: typeof m.address === 'string' ? m.address : '',
              rating: Number(m.rating) || 0,
              reviews: Number(m.reviews) || 0,
              phone: typeof m.phone === 'string' ? m.phone : '',
              website: typeof m.website === 'string' ? m.website : '',
              vibe: Array.isArray(m.vibe) ? (m.vibe as string[]) : [],
            } as AppItem,
            idx,
          );
        })
        .filter((p): p is ScoutPlace => p !== null),
    );
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch; state is set after the request resolves
    loadSaved();
  }, [user?.id, loadSaved]);

  // Only seed radius when the signed-in account or its setting changes.
  useEffect(()=>{
    if(!user?.id || !tasteReady)return;
    const timer=window.setTimeout(()=>setFilter(prev=>({...prev,maxDistance:settings.discoveryRadiusKm*1000})),0);
    return ()=>window.clearTimeout(timer);
  },[user?.id,tasteReady,settings.discoveryRadiusKm]);

  const toAppItem = (place: ScoutPlace): AppItem => ({
    id: place.id,
    itemType: 'restaurant',
    name: place.name,
    cat: place.cat,
    img: place.illustrative ? '' : place.img,
    lat: place.lat,
    lng: place.lng,
    placeId: place.placeId,
    address: place.address,
    rating: place.rating,
    reviews: place.reviews,
    phone: place.phone,
    website: place.website,
    vibe: place.vibe,
  });

  const handleAction = async (place: ScoutPlace, action: 'save' | 'share') => {
    if (action === 'share') {
      // Asks where: FUZO friends/groups or other apps. The link opens Scout on this place.
      const params = new URLSearchParams({ name: place.name, lat: String(place.lat), lng: String(place.lng) });
      if (place.placeId) params.set('place', place.placeId);
      if (/^(geoapify:|directory:|toronto:|community-)/.test(place.id)) params.set('listing',place.id);
      setSharing({
        title: place.name,
        subtitle: place.address || place.cat,
        image: place.illustrative ? undefined : place.img || undefined,
        url: `/scout?${params.toString()}`,
        text: `Check out ${place.name} on FUZO`,
        item: toAppItem(place),
      });
      return;
    }

    // Save/unsave, via the same saved_items pipeline the Activity tab's
    // Places grid already reads from - real persistence, not a console.log.
    const isSaved = savedPlaceIds.has(place.id);
    if (isSaved) {
      const result = await PlateService.removeFromPlate({ itemId: place.id, itemType: 'restaurant' });
      if (result.success) {
        setSavedPlaceIds((prev) => {
          const next = new Set(prev);
          next.delete(place.id);
          return next;
        });
        refreshTaste();
        showActionToast(`Removed ${place.name} from your saved places`);
        loadSaved();
      } else {
        showActionToast(result.error || 'Could not remove from saved places');
      }
      return;
    }

    const normalized = normalizeItemForPlateSave(toAppItem(place));
    const result = await PlateService.saveToPlate({
      itemId: normalized.itemId,
      itemType: normalized.itemType,
      metadata: normalized.metadata,
    });
    if (result.success) {
      setSavedPlaceIds((prev) => new Set(prev).add(place.id));
      refreshTaste();
      showActionToast(`Saved ${place.name} to your places`);
      loadSaved();
    } else {
      showActionToast(result.error === 'User not authenticated' ? 'Sign in to save places' : (result.error || 'Could not save this place'));
    }
  };

  function onMapReady(controller:FreeMap) {
      mapInstanceRef.current = controller;
      const {map} = controller;
      setMapsFailed(false);
      setIsMapReady(true);
      map.setZoom(12);
      // /scout?place=<google place_id>&lat=&lng=&name= (from the dashboard).
      const params = new URLSearchParams(window.location.search);
      const listing = params.get('listing');
      const listingId = listing && /^(geoapify:|directory:|toronto:|community-)/.test(listing) ? listing : undefined;
      const linkLat = Number(params.get('lat'));
      const linkLng = Number(params.get('lng'));
      const deepLink = params.has('lat') && params.has('lng') && Math.abs(linkLat)<=90 && Math.abs(linkLng)<=180
        ? { listingId, placeId: params.get('place') || undefined, restaurantId: params.get('rid') || undefined, name: params.get('name') || 'Place', lat: linkLat, lng: linkLng }
        : null;
      // view=area (e.g. a city from the dashboard): just centre on it and show
      // its food spots - no single-place popup.
      const areaOnly = params.get('view') === 'area';
      // dir=1 (a Directions button): draw the route from the user's location instead of the popup.
      const wantsDirections = params.get('dir') === '1';
      if (deepLink) {
        map.setCenter({ lat: deepLink.lat, lng: deepLink.lng });
        map.setZoom(areaOnly ? 13 : 15);
        setMapZoom(areaOnly ? 14 : 16);
        if (wantsDirections && !areaOnly) startDirectionsRef.current(deepLink);
        else if (!areaOnly) setPendingPlace(deepLink);
      }

      applyMapCentre(controller);
      map.on('moveend', () => {
        const {lat,lng} = map.getCenter().wrap();
        setViewCenter({lat,lng});
        setMapZoom(Math.round(map.getZoom())+1);
      });
      currentLocation().then(pos => {
        if (!mounted.current || mapInstanceRef.current !== controller) return;
        setUserLocation(pos);
        if (!deepLink && getDistanceInMeters(map.getCenter().lat,map.getCenter().lng,TORONTO.lat,TORONTO.lng)<10) {
          map.setCenter(pos);
          applyMapCentre(controller);
        }
      }).catch(()=>{});
  }

  useEffect(() => {
    const controller = mapInstanceRef.current;
    if (!isMapReady || !controller) return;
    // Food-app style pins: nearby places merge into one pill with a count and
    // "Name +N more"; FUZO restaurants lead their group and show any real offer.
    // While directions are open only the route shows (like Google Maps) - plus
    // the restaurants along it when "Food along the way" is on.
    // (No pins at all while choosing a spot on the map - just the centre pin.)
    const pinPlaces = picking || isPinningMode ? [] : directions.open ? alongPlaces ?? [] : shownPlaces;
    const groups = groupPlaces(pinPlaces, mapZoom, (p) => !!p.directoryOwner || !!fuzoLinkFor(p), 110);
    const markers = groups.map((group) => {
      const leadFuzo = group.lead.directoryOwner || fuzoLinkFor(group.lead);
      const tag = group.places.map((p) => fuzoLinkFor(p)?.offerTitle).find(Boolean) ?? null;
      const el = buildPinElement(group, { isFuzo: !!leadFuzo, tag });
      const wrapper = document.createElement('div');
      wrapper.append(el);
      wrapper.style.zIndex = String(leadFuzo ? 500 : tag ? 400 : 100 + group.places.length);
      wrapper.addEventListener('click', event => {
          event.stopPropagation();
          if (group.places.length === 1) {
            setSelectedPlace(group.lead);
            return;
          }
          // Zoom into the group; if it's all one spot (or already zoomed in), open the lead.
          const lats = group.places.map((p) => p.lat);
          const lngs = group.places.map((p) => p.lng);
          const spread = Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lngs) - Math.min(...lngs));
          if (spread < 0.0003 || mapZoom >= 18) {
            setSelectedPlace(group.lead);
            return;
          }
          const zoom = controller.map.getZoom();
          controller.fit(group.places,80);
          if (controller.map.getZoom() <= zoom) controller.map.setZoom(zoom + 1);
      });
      return controller.addMarker(group,{element:wrapper,anchor:'top-left'});
    });
    return () => { markers.forEach(marker=>marker.remove()); };
  }, [isMapReady, shownPlaces, fuzoLinkFor, mapZoom, directions.open, alongPlaces, picking, isPinningMode]);

  // --- Deep link: open the linked place once its area has loaded ---
  // Use the link coordinates even when the place isn't in the local results.
  if (
    pendingPlace &&
    (!/^(directory:|toronto:)/.test(pendingPlace.listingId??'') || catalog?.center===mapCenter) &&
    isMapReady &&
    !isLoading &&
    mapCenter &&
    Math.abs(mapCenter.lat - pendingPlace.lat) < 0.0005 &&
    Math.abs(mapCenter.lng - pendingPlace.lng) < 0.0005
  ) {
    // A FUZO restaurant (rid) keeps its marker id, so its pop-up shows "View on FUZO".
    const fuzoId = pendingPlace.restaurantId ? `fuzo-rest-${pendingPlace.restaurantId}` : null;
    const found =
      activePlaces.find(p=>p.id===pendingPlace.listingId) ??
      (fuzoId ? activePlaces.find((p) => p.id === fuzoId) : undefined) ??
      (pendingPlace.placeId ? activePlaces.find((p) => p.placeId === pendingPlace.placeId) : undefined);
    setSelectedPlace(
      found ?? {
        id: fuzoId || pendingPlace.listingId || pendingPlace.placeId || `link-${pendingPlace.lat},${pendingPlace.lng}`,
        placeId: pendingPlace.placeId,
        markerSource: fuzoId || pendingPlace.listingId?.startsWith('community-') ? 'fuzo' : 'nearby',
        name: pendingPlace.name,
        cat: pendingPlace.listingId?.startsWith('toronto:') ? 'Restaurant · Unverified' : 'Restaurant',
        rating: 0,
        reviews: 0,
        address: '',
        phone: '',
        website: '',
        vibe: [],
        img: '',
        lat: pendingPlace.lat,
        lng: pendingPlace.lng,
        timings: {},
        menu: [],
        userReviews: [],
        photos: [],
      },
    );
    setPendingPlace(null);
  }

  // "Search this area": until the first search, then once the map has moved
  // well away from it or the radius has grown.
  const movedAway =
    !!searched &&
    !!viewCenter &&
    getDistanceInMeters(searched.lat, searched.lng, viewCenter.lat, viewCenter.lng) > Math.max(500, searched.radius * 0.25);
  const showSearchArea =
    isMapReady && !mapsFailed && !directions.open && !nav.active && !directions.pick && (!searched || movedAway || filter.maxDistance > searched.radius);

  // --- Legend Counts ---

  return (
    <div className={`scout-root${nav.active ? ' is-navigating' : ''}${directions.pick ? ' is-picking' : ''}`} style={{ position: 'relative', width: '100%', height: '100%' }}>
      {/* Map canvas */}
      <div style={{ position:'absolute', inset:0, zIndex:0 }} id="scout-map">
        <FreeMapView initialCenter={TORONTO} controls={false} showTorontoCredit pins={EMPTY_PINS} onSelect={()=>{}}
          location={directions.open || isPinningMode ? null : userLocation} onPick={handleMapClick}
          onReady={onMapReady} onError={()=>setMapsFailed(true)} />
      </div>
      {mapsFailed && <MapUnavailable hint="You can still browse FUZO's places in the list." />}

      {/* Search bar */}
      <div className="scout-search">
        <div style={{ position: 'relative' }}>
          <div className="scout-search__bar">
            <form onSubmit={handleSearch} className="scout-search__form">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchQuery(val);
                  setShowSuggestions(true);
                  if (!val || activePlaces.some(p=>matchesQuery(p,val))) lookup.clear();
                  else lookup.search(val);
                  if (!val) setLocalQuery('');
                }}
                onFocus={() => setShowSuggestions(true)}
                onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                placeholder="Search food territory..."
                className="scout-search__input"
              />
              {searchQuery && (
                <button type="button" onClick={() => { setSearchQuery(''); setLocalQuery(''); lookup.clear(); setShowSuggestions(false); }} className="scout-search__clear">
                  <X size={18} />
                </button>
              )}
              <button type="submit" className="scout-search__submit">
                <Search size={18} strokeWidth={2.5} />
              </button>
            </form>
            <div className="scout-search__divider" />
            <button type="button" onClick={()=>{setIsPinningMode(false); directions.openPlanner();}} className="scout-search__route-btn" aria-label="Directions" title="Directions">
              <div className="scout-search__route-icon">
                <Navigation size={16} />
              </div>
            </button>
          </div>

          {showSuggestions && suggestions.length > 0 && (
            <div className="scout-suggestions">
              {suggestions.map((sug, i) => (
                <button
                  key={i}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { setShowSuggestions(false);
                    lookup.clear();
                    if (sug.place) { setSearchQuery(sug.text); handlePlaceSelect(sug.place); }
                    else if (mapInstanceRef.current) {
                      setSearchQuery('');
                      mapInstanceRef.current.map.jumpTo({center:sug.point,zoom:13});
                      fetchPlaces(mapInstanceRef.current);
                    } }}
                  className="scout-suggestions__item"
                >
                  <MapPin size={14} style={{ color: '#a8a29e', flexShrink: 0 }} />
                  <span>{sug.text}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Legend (hidden while directions are open - the panel takes that spot) */}
        {!directions.open && (
        <div className="scout-legend">
          {(
            [
              ['nearby', 'Nearby'],
              ['fuzo', 'FUZO'],
              ['saved', 'Saved'],
            ] as const
          ).map(([src, label]) => (
            <button
              key={src}
              type="button"
              className={`scout-legend__item${sourceView === src ? ' is-active' : ''}`}
              aria-pressed={sourceView === src}
              onClick={() => pickSource(src)}
              title={sourceView === src ? 'Show all places' : `Show only ${label}`}
            >
              <span className={`scout-legend__dot scout-legend__dot--${src}`} />
              <span>{label} ({sourceCounts[src]})</span>
            </button>
          ))}
        </div>
        )}
      </div>

      {/* FAB cluster */}
      <div className="scout-fabs">
        <button
          onClick={() => {
            if (mapInstanceRef.current) applyMapCentre(mapInstanceRef.current);
            loadFuzo();
          }}
          className="scout-fab"
          aria-label="Refresh FUZO places here"
          title="Refresh FUZO places here"
        >
          <RefreshCw size={18} />
        </button>
        <button
          onClick={handleRecenterMap}
          className="scout-fab"
          aria-label="Go to my location"
          title="Go to my location"
        >
          <Locate size={18} />
        </button>
        <button
          onClick={() => setIsPinningMode(!isPinningMode)}
          aria-pressed={isPinningMode}
          className={`scout-fab scout-fab--pin${isPinningMode ? ' is-active' : ''}`}
          title="Drop a Pin"
        >
          <MapPin size={20} strokeWidth={3} />
        </button>
      </div>

      {showSearchArea && (
        <button
          type="button"
          className="scout-search-area"
          disabled={isLoading}
          onClick={() => { if (mapInstanceRef.current) fetchPlaces(mapInstanceRef.current, searchQuery.trim() || undefined); }}
        >
          {isLoading ? <Loader2 size={15} className="scout-spin" aria-hidden="true" /> : <Search size={15} aria-hidden="true" />} Search this area
        </button>
      )}

      {/* Overlay panels */}
      {nav.active && directions.target ? (
        <ScoutNavigation
          destName={directions.target.name}
          nextManeuver={nav.nextManeuver}
          nextText={nav.nextText}
          thenText={nav.thenText}
          toTurn={nav.toTurn}
          remainingM={nav.remainingM}
          remainingS={nav.remainingS}
          hasFix={!!nav.pos}
          gpsError={nav.gpsError}
          arrived={nav.arrived}
          muted={nav.muted}
          following={nav.following}
          googleHref={googleDirectionsUrl(directions.target, { mode: directions.mode, navigate: true })}
          onToggleMute={nav.toggleMute}
          onRecenter={nav.recenter}
          onExit={exitNav}
        />
      ) : directions.pick ? (
        <ScoutPickOverlay pick={directions.pick} onConfirm={directions.confirmPick} onCancel={directions.cancelPick} />
      ) : directions.open ? (
        <ScoutDirectionsPanel
          target={directions.target}
          from={directions.from}
          gps={directions.gps}
          mode={directions.mode}
          onModeChange={directions.setMode}
          onTargetChange={directions.setTarget}
          onFromChange={directions.setFrom}
          status={directions.status}
          alongWay={directions.alongWay}
          onAlongWayChange={directions.setAlongWay}
          alongStatus={alongPlaces ? {status:'ready',places:alongPlaces} : {status:'off'}}
          onSelectPlace={setSelectedPlace}
          onRetry={directions.retry}
          onClose={closeDirections}
          onStart={onStartDirections}
          collapsed={dirCollapsed}
          onToggleCollapsed={toggleDirCollapsed}
          onPickOnMap={directions.startPick}
        />
      ) : (
      <ScoutDiscoveryPanel
        places={shownPlaces}
        openSignal={panelOpenSignal}
        sourceLabel={sourceView === 'all' ? undefined : sourceView === 'nearby' ? 'Nearby' : sourceView === 'fuzo' ? 'FUZO' : 'Saved'}
        onClearSource={() => setSourceView('all')}
        onPlaceSelect={handlePlaceSelect}
        filter={filter}
        onFilterChange={setFilter}
        canLoadMore={!!nextPage}
        loadingMore={isLoadingMore}
        onLoadMore={()=>{ if (nextPage) void requestPage(nextPage); }}
        searched={!!searched}
        onClose={() => { }}
      />
      )}

      {selectedPlace && (
        <ScoutPlaceModal
          key={selectedPlace.id}
          onDirectoryChange={refreshCatalog}
          place={activePlaces.find(p=>p.id===selectedPlace.id) ?? selectedPlace}
          modalTab={modalTab}
          setModalTab={setModalTab}
          isLoadingDetails={false}
          isSaved={savedPlaceIds.has(selectedPlace.id)}
          fuzoRestaurant={fuzoLinkFor(selectedPlace)}
          onClose={() => setSelectedPlace(null)}
          onAction={handleAction}
          onDirections={(p) => {
            setSelectedPlace(null);
            directions.start({ name: p.name, lat: p.lat, lng: p.lng, placeId: p.placeId });
          }}
        />
      )}

      <ShareSheet payload={sharing} onClose={() => setSharing(null)} />

      {actionToast && (
        <div className="toast show position-fixed start-50 translate-middle-x bg-dark text-white rounded-pill px-3 py-2 shadow" style={{ zIndex: 1050, bottom: 'calc(5.5rem + env(safe-area-inset-bottom))' }}>
          {actionToast}
        </div>
      )}

      {isAddPinModalOpen && createPortal(
        <ScoutAddPinModal
          initialCoordinates={addPinCoords}
          onClose={() => { setIsAddPinModalOpen(false); setAddPinCoords(undefined); }}
          onSuccess={() => { loadFuzo(); }}
        />, document.body
      )}
    </div>
  );
}
