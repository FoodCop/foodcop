'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { ChevronDown, Home, LocateFixed, Map as MapIcon, MapPin } from 'lucide-react';
import { geoQuery } from '@/lib/maps/geoClient';
import type { LocationState } from './useNearbyPlaces';

const LocationPickerModal = dynamic(() => import('@/components/profile/LocationPickerModal'), { ssr: false });

// "📍 Near Bang Rak, Bangkok · Change" at the top of For you: shows which
// location the dashboard is using and lets the user fix it when the browser's
// guess is wrong - Use my current location (fresh, high-accuracy fix), Use my
// home area, or Pick on map. Everything on For you follows this location.

// A browser fix this coarse is usually network/IP-based - flag it.
const APPROX_METERS = 3000;

export function LocationChip({
  loc,
  onUseCurrent,
  onUseHome,
  onPick,
  variant = 'card',
}: {
  loc: LocationState;
  onUseCurrent: () => void;
  onUseHome: () => Promise<boolean>;
  onPick: (lat: number, lng: number, label?: string) => void;
  /** 'card' = the full row (used when no location is set); 'inline' = a compact
   *  "📍 Sherpur, Maghar ⌄" control in a section header (client, 2026-10-07). */
  variant?: 'card' | 'inline';
}) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [noHome, setNoHome] = useState(false);
  // Place name for the current point, keyed by the point so a new location re-labels.
  const [named, setNamed] = useState<{ key: string; label: string | null } | null>(null);
  const key = loc.status === 'ready' ? `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}` : '';

  const lat = loc.status === 'ready' ? loc.lat : null;
  const lng = loc.status === 'ready' ? loc.lng : null;
  const supplied = loc.status === 'ready' ? loc.label : undefined;
  useEffect(() => {
    if (lat == null || lng == null || supplied) return;
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      const [hit] = await geoQuery({action:'reverse',point:{lat,lng}},abort.signal).catch(()=>[]);
      if (!abort.signal.aborted) setNamed({key,label:hit?.area ?? null});
    }, 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [lat,lng,key,supplied]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const unknown = loc.status === 'unavailable';
  const ready = loc.status === 'ready';
  const label = ready ? loc.label ?? (named?.key === key ? named.label : null) : null;
  const approx = ready && loc.source === 'gps' && (loc.accuracy ?? 0) > APPROX_METERS;
  const sourceText = unknown
    ? 'Allow location, use your home area, or pick a spot'
    : !ready
    ? 'Finding your location…'
    : loc.source === 'picked'
      ? 'Chosen on the map'
      : loc.source === 'home'
        ? 'Your home area'
        : approx
          ? `Approximate · within ~${Math.round((loc.accuracy ?? 0) / 1000)} km`
          : 'Your current location';

  // The Change menu, shared by both looks.
  const menu = open && (
    <>
      <button type="button" className="fz-dash-loc__scrim" aria-label="Close" onClick={() => setOpen(false)} />
      <div className="fz-dash-loc__menu" role="menu">
        <button
          type="button"
          role="menuitem"
          className="fz-dash-loc__item"
          onClick={() => {
            setOpen(false);
            onUseCurrent();
          }}
        >
          <span className="fz-dash-loc__item-icon"><LocateFixed size={16} /></span>
          <span>
            <strong>Use my current location</strong>
            <small>Ask this device again (precise)</small>
          </span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="fz-dash-loc__item"
          onClick={async () => {
            const ok = await onUseHome();
            if (ok) setOpen(false);
            else setNoHome(true);
          }}
        >
          <span className="fz-dash-loc__item-icon"><Home size={16} /></span>
          <span>
            <strong>Use my home area</strong>
            <small>{noHome ? 'No home area saved - set it in Profile > Settings' : 'From your profile settings'}</small>
          </span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="fz-dash-loc__item"
          onClick={() => {
            setOpen(false);
            setPicking(true);
          }}
        >
          <span className="fz-dash-loc__item-icon"><MapIcon size={16} /></span>
          <span>
            <strong>Pick on map</strong>
            <small>Drop a pin anywhere</small>
          </span>
        </button>
      </div>
    </>
  );

  const picker = picking && (
    <LocationPickerModal
      initialLat={ready ? loc.lat : null}
      initialLng={ready ? loc.lng : null}
      onClose={() => setPicking(false)}
      onConfirm={({ lat, lng, area }) => {
        setPicking(false);
        onPick(lat, lng, area || lat.toFixed(4)+', '+lng.toFixed(4));
      }}
    />
  );

  const toggleMenu = () => {
    setNoHome(false);
    setOpen((v) => !v);
  };

  // Compact header control: "📍 Sherpur, Maghar ⌄" (opens the same menu).
  if (variant === 'inline') {
    const short = unknown ? 'Set location' : ready ? label ?? 'Near you' : 'Locating…';
    const comma = short.indexOf(',');
    const areaPart = comma > 0 ? short.slice(0, comma) : short;
    const restPart = comma > 0 ? short.slice(comma) : '';
    return (
      <div className="fz-loc-inline">
        <button
          type="button"
          className={`fz-loc-inline__btn${approx ? ' is-approx' : ''}`}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Location: ${short}. ${sourceText}. Change location`}
          title={`${sourceText}${approx ? ' - not right? Change it' : ''}`}
          onClick={toggleMenu}
        >
          <MapPin size={18} className="fz-loc-inline__pin" aria-hidden="true" />
          <span className="fz-loc-inline__label">
            {/* Narrow phones show just the area ("Sherpur"); wider screens the full "Sherpur, Maghar". */}
            {areaPart}
            {restPart && <span className="fz-loc-inline__rest">{restPart}</span>}
          </span>
          <ChevronDown size={16} className="fz-loc-inline__chev" aria-hidden="true" />
        </button>
        <div className="fz-dash-loc__anchor">{menu}</div>
        {picker}
      </div>
    );
  }

  return (
    <div className="fz-dash-loc">
      <span className={`fz-dash-loc__icon${approx || unknown ? ' is-approx' : ''}`} aria-hidden="true">
        <MapPin size={16} />
      </span>
      <span className="fz-dash-loc__text">
        <strong>{unknown ? 'Location not set' : ready ? (label ? `Near ${label}` : 'Near you') : 'Locating…'}</strong>
        <span className={approx ? 'is-approx' : ''}>
          {sourceText}
          {approx && ' - not right? Change it'}
        </span>
      </span>

      <div className="fz-dash-loc__anchor">
        <button type="button" className="fz-dash-loc__change" aria-haspopup="menu" aria-expanded={open} onClick={toggleMenu}>
          Change <ChevronDown size={14} />
        </button>
        {menu}
      </div>

      {picker}
    </div>
  );
}
