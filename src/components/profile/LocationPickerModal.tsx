'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import FreeMapView from '@/components/maps/FreeMapView';
import { currentLocation, type FreeMap, type Point } from '@/lib/maps/freeMap';
import { geoQuery } from '@/lib/maps/geoClient';
import { MapUnavailable } from '@/components/maps/MapUnavailable';


// Toronto - matches the "Toronto, ON" placeholder onboarding already uses
// for its plain-text location field, so a user with no prior pin lands
// somewhere sensible rather than off the coast of Africa (0,0).
const DEFAULT_CENTER = { lat: 43.6532, lng: -79.3832 };

interface LocationPickerModalProps {
  initialLat?: number | null;
  initialLng?: number | null;
  onConfirm: (result: { lat: number; lng: number; address: string; area?: string }) => void;
  onClose: () => void;
  /** Heading; defaults to "Set your location". */
  title?: string;
  /** Stacking order; the Create flow (z-index 1100) needs it above itself. */
  zIndex?: number;
}

export default function LocationPickerModal({ initialLat, initialLng, onConfirm, onClose, title = 'Set your location', zIndex = 1080 }: LocationPickerModalProps) {
  const controller = useRef<FreeMap | null>(null);
  const [mapsFailed, setMapsFailed] = useState(false);
  const [position, setPosition] = useState<Point | null>(
    initialLat != null && initialLng != null ? { lat:initialLat, lng:initialLng } : null,
  );
  const [isLocating, setIsLocating] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const sequence = useRef(0);

  useEffect(() => () => {
    pending.current?.abort();
    sequence.current++;
  }, []);

  function pick(point: Point) {
    if (isConfirming) return;
    sequence.current++;
    setIsLocating(false);
    setError(null);
    setPosition(point);
  }

  async function handleDetectLocation() {
    const id = ++sequence.current;
    setIsLocating(true);
    setError(null);
    try {
      const next = await currentLocation();
      if (id !== sequence.current) return;
      pick(next);
      controller.current?.map.easeTo({center:next,zoom:14});
    } catch {
      if (id !== sequence.current) return;
      setError('Could not detect your location. Check your browser permissions.');
      setIsLocating(false);
    }
  }

  async function handleConfirm() {
    if (!position || isConfirming) return;
    setIsConfirming(true);
    const {lat,lng} = position;
    const abort = new AbortController();
    pending.current = abort;
    const [match] = await geoQuery({action:'reverse',point:position},abort.signal).catch(()=>[]);
    if (abort.signal.aborted) return;
    setIsConfirming(false);
    onConfirm({lat,lng,area:match?.area,address:match?.address || lat.toFixed(5)+', '+lng.toFixed(5)});
  }

  return createPortal(
    <div className="modal show d-block" tabIndex={-1} style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex }}>
      <div className="modal-dialog modal-dialog-centered modal-lg">
        <div className="modal-content border-0 shadow-lg rounded-4 overflow-hidden">
          <div className="d-flex justify-content-between align-items-center p-3 border-bottom">
            <h6 className="fw-bold mb-0">{title}</h6>
            <button type="button" className="btn-close" onClick={onClose} aria-label="Close" />
          </div>
          <div style={{position:'relative',height:360,pointerEvents:isConfirming ? 'none' : undefined}}>
            <FreeMapView initialCenter={position ?? DEFAULT_CENTER} location={position ?? DEFAULT_CENTER}
              controls={false} draggable pins={[]} onSelect={()=>{}} onPick={pick}
              onReady={instance=>{
                controller.current = instance;
                setMapsFailed(false);
                if (position) instance.map.jumpTo({center:position,zoom:14});
              }}
              onError={()=>setMapsFailed(true)} />
            {mapsFailed && <MapUnavailable hint="You can still use your current location below." />}
          </div>
          <div className="p-3">
            {error && <div className="alert alert-danger small py-2 mb-2">{error}</div>}
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary w-100 mb-2"
              onClick={handleDetectLocation}
              disabled={isLocating || isConfirming}
            >
              {isLocating ? 'Detecting…' : '📍 Detect my location'}
            </button>
            <div className="text-muted small text-center">or tap/drag the pin on the map</div>
          </div>
          <div className="modal-footer bg-light border-top-0 p-3 d-flex gap-2">
            <button type="button" className="btn btn-outline-secondary flex-fill" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary flex-fill fw-bold" onClick={handleConfirm} disabled={isConfirming || isLocating || !position}>
              {isConfirming ? 'Saving…' : 'Use this location'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
