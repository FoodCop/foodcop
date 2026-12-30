'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { addressSuggestions } from '@/lib/maps/geoClient';
import type { Point } from '@/lib/maps/freeMap';

export type PlaceSuggestion = Point & { text: string; placeId: string };

export function usePlaceSearch(bias?: Point | null) {
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const lookup = useMemo(() => addressSuggestions(
    matches => setSuggestions(matches.map(p => ({ ...p, text: p.address, placeId: p.id }))),
    () => setSuggestions([]),
  ), []);
  const clear = useCallback(() => {
    lookup.cancel();
    setSuggestions([]);
  }, [lookup]);
  useEffect(() => lookup.cancel, [lookup]);
  const distance = (p: Point) => bias ? Math.hypot(p.lat - bias.lat, p.lng - bias.lng) : 0;
  return { suggestions: [...suggestions].sort((a,b) => distance(a) - distance(b)), search: lookup.search, clear };
}
