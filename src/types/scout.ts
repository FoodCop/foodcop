import type { CommunityPlace } from '@/lib/services/communityPlacesService';

// Ported from legacy/fuzoapp/src/features/scout/types/scoutUi.ts
// Changes: none (pure types)

export interface ScoutMenuSection {
  section: string;
  items: string[];
}

export interface ScoutUserReview {
  user: string;
  rating: number;
  text: string;
  time?: string;
}

export type ScoutTimings = Record<string, string>;

export type PrimaryProfileType = 'chef' | 'individual' | 'restaurant' | 'culinary_team' | 'private_chef';

export interface ScoutFilter {
  type: 'all' | 'top' | 'open' | 'distance';
  rating: number;
  openNow: boolean;
  maxDistance: number;
  sortBy: 'match' | 'rating' | 'distance' | 'reviews';
}

export interface ScoutPlace {
  id: string;
  placeId?: string;
  markerSource?: 'nearby' | 'fuzo' | 'google' | 'saved';
  name: string;
  cat: string;
  rating: number;
  reviews: number;
  address: string;
  phone: string;
  website: string;
  vibe: string[];
  img: string;
  lat: number;
  lng: number;
  timings: ScoutTimings;
  menu: ScoutMenuSection[];
  userReviews: ScoutUserReview[];
  photos: string[];
  matchPercentage?: number;
  discoveryScore?:number;
  trending?:boolean;
  isNewFind?: boolean;
  notes?: string;
  time?: string;
  priceLevel?: number;
  editorialSummary?: string;
  dineIn?: boolean;
  takeout?: boolean;
  delivery?: boolean;
  reservable?: boolean;
  plusCode?: string;
  directoryOwner?: string|null;
  illustrative?: boolean;
  currentOpeningHours?: {
    open_now?: boolean;
    weekday_text?: string[];
  };
  distanceText?: string;
  /** Distance from the map centre, for the Distance sort. */
  distanceMeters?: number;
  wheelchairAccessibleEntrance?: boolean;
  servesBeer?: boolean;
  servesWine?: boolean;
  servesBreakfast?: boolean;
  servesBrunch?: boolean;
  servesLunch?: boolean;
  servesDinner?: boolean;
  servesVegetarianFood?: boolean;
  menuLink?: string;
  /** A restaurant FUZO members added (Community Added / Verified by Community). */
  community?: CommunityPlace;
}
