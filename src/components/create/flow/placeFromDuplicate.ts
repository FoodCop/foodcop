import type { PlaceDuplicate } from '@/lib/services/communityPlacesService';
import type { PostPlace } from '@/lib/services/postService';

/**
 * The existing place a new restaurant would duplicate, as the post's place.
 */
export async function placeFromDuplicate(d: PlaceDuplicate): Promise<PostPlace> {
  const base: PostPlace = { name: d.name, address: d.address ?? null, lat: d.lat, lng: d.lng, placeId: d.placeId ?? null };
  if (d.kind === 'restaurant') return { ...base, restaurantId: d.id ?? null };
  if (d.kind === 'community') return { ...base, communityPlaceId: d.id ?? null };
  return { ...base, listed: true };
}
