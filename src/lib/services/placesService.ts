import type { Point } from '@/lib/maps/freeMap';
import { geoQuery } from '@/lib/maps/geoClient';
import type { Venue } from '@/lib/maps/geoProvider';

export type TravelMode = 'DRIVE' | 'TWO_WHEELER' | 'WALK';

export type ListingResults = { places: Venue[]; error?: string };

export async function searchListings(point: Point | null, radius: number, name?: string): Promise<ListingResults> {
  try {
    if (point) return { places: await geoQuery({action:'nearby', point, radius, name}) };
    if (!name?.trim()) return {places:[]};
    return {places: await geoQuery({action:'listing', text:name})};
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    const error = code === 'sign_in' ? 'Sign in to search for more places.'
      : code === 'daily_limit' || code === 'user_limit' ? 'The daily place search limit has been reached.'
      : 'Place search is unavailable right now.';
    return {places:[],error};
  }
}
