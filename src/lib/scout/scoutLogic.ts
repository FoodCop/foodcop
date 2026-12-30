// Ported from legacy/fuzoapp/src/features/scout/lib/scoutLogic.ts
// Changes: updated import paths

import {compareDiscovery} from '@/lib/recommendation/restaurantRanking';
import type { AppItem } from '@/types/appItem';
import type { ScoutPlace, ScoutFilter } from '@/types/scout';

export const toSavedScoutPlace = (item: AppItem, index: number): ScoutPlace => {
  return {
    ...item,
    id: item.id || `saved-${index}`,
    name: item.name || 'Saved Place',
    cat: item.cat || 'Restaurant',
    img: item.img || '',
    rating: item.rating || 0,
    reviews: item.reviews || 0,
    address: item.address || '',
    lat: item.lat || 0,
    lng: item.lng || 0,
    markerSource: 'saved',
    vibe: item.vibe || [],
    phone: item.phone || '',
    website: item.website || '',
    timings: item.timings || {},
    menu: item.menu || [],
    userReviews: item.userReviews || [],
    photos: item.photos || []
  };
};

export const getDistanceInMeters = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const R = 6371e3;
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;

  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) *
    Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
};

export const filterPlaces = (places: ScoutPlace[], filter: ScoutFilter): ScoutPlace[] => {
  let filtered = [...places];

  if (filter.type === 'top') {
    filtered = filtered.filter(p => p.rating >= 4.5);
  } else if (filter.type === 'open') {
    // Real opening status only (Google's open_now, or a FUZO restaurant's own
    // hours) - places whose hours are unknown aren't shown as open.
    filtered = filtered.filter(p => p.currentOpeningHours?.open_now === true);
  }
  // 'distance' doesn't filter - it changes the order (see chipSort).

  if (filter.rating > 0) {
    filtered = filtered.filter(p => p.rating >= filter.rating);
  }

  return filtered;
};

/** The chip picks the order: Top Rated = best first, Distance = nearest first. */
export const chipSort = (filter: ScoutFilter): ScoutFilter['sortBy'] =>
  filter.type === 'top' ? 'rating' : filter.type === 'distance' ? 'distance' : filter.sortBy;

export const sortPlaces = (places: ScoutPlace[], sortBy: ScoutFilter['sortBy']): ScoutPlace[] => {
  const sorted = [...places];
  switch (sortBy) {
    case 'match':
      return sorted.sort((a,b)=>compareDiscovery(
        {id:a.id,score:a.discoveryScore??0,distanceMeters:a.distanceMeters??Infinity},
        {id:b.id,score:b.discoveryScore??0,distanceMeters:b.distanceMeters??Infinity},
      ));
    case 'rating':
      return sorted.sort((a, b) => b.rating - a.rating || b.reviews - a.reviews);
    case 'reviews':
      return sorted.sort((a, b) => b.reviews - a.reviews);
    case 'distance':
      return sorted.sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));
    default:
      return sorted;
  }
};

export const shouldApplyLatestRequest = (
  mountedRef: React.MutableRefObject<boolean>,
  requestSeq: number,
  requestSeqRef: React.MutableRefObject<number>
) => {
  return mountedRef.current && requestSeq === requestSeqRef.current;
};
