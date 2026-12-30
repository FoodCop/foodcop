'use client';

import { useEffect, useState } from 'react';
import { Loader2, MapPin, Play, Search } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { createClient } from '@/lib/supabase/client';
import AppDock from '@/components/nav/AppDock';
import TakoAssistant from '@/components/tako/TakoAssistant';
import { ScoutAddPinModal } from '@/components/scout/ScoutAddPinModal';
import { VideoPlayerModal } from '@/components/ui/VideoPlayerModal';
import {useRestaurantTaste} from '@/lib/hooks/useRestaurantTaste';
import { aggregateForUser, pickTopCuisine, getSuggestedVideos, type SuggestedVideo } from '@/lib/services/recommendationService';
import { Rail, SkeletonCards } from '@/components/dashboard/Rail';
import DashPlaceCard from '@/components/dashboard/DashPlaceCard';
import { NearbyCities } from '@/components/dashboard/NearbyCities';
import { useNearbyPlaces } from '@/components/dashboard/useNearbyPlaces';
import { LocationChip } from '@/components/dashboard/LocationChip';
import FinishProfileCard from '@/components/onboarding/FinishProfileCard';

// The Tako page (/tako): the dock's centre button and the navbar logo open it
// (client, 2026-11-04). It is the original Tako screen (mascot, ask bar, Eat
// Out / Cook / Explore and the chat; TakoAssistant variant="page") with what
// used to be Home's "For you" underneath: Explore cities / countries,
// Recommended Restaurants and Watch & Cook.
// Everything here is FUZO's own data; Geoapify is only called by "Show more
// nearby" (docs/GOOGLE_COST_PLAN.md). Styles: _tako-home.scss.

export default function TakoHomeView() {
  const { user } = useAuth();

  const {taste,settings,ready:tasteLoaded}=useRestaurantTaste(user?.id);
  const [showTrends,setShowTrends]=useState(false);
  const [topCuisine, setTopCuisine] = useState<string | undefined>(undefined);
  const [dnaLuxury, setDnaLuxury] = useState<number | undefined>(undefined);
  const [videos, setVideos] = useState<SuggestedVideo[]>([]);
  const [loadingVideos, setLoadingVideos] = useState(true);
  const [activeVideo, setActiveVideo] = useState<SuggestedVideo | null>(null);

  // Restaurant-pin prompt for business profiles - null = not yet known.
  const [isBusinessProfile, setIsBusinessProfile] = useState<boolean | null>(null);
  const [hasPinnedRestaurant, setHasPinnedRestaurant] = useState<boolean | null>(null);
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);

  // Taste aggregate + videos - keyed off the user's own data, no location needed.
  useEffect(() => {
    if (!user || !tasteLoaded) return;
    let cancelled = false;

    (async () => {
      const supabase = createClient();
      if (supabase && settings.useActivityForMl) {
        const { data: taste } = await supabase.from('taste_profiles').select('dna_scores').eq('user_id', user.id).maybeSingle();
        if (!cancelled && taste?.dna_scores) setDnaLuxury(taste.dna_scores.luxury);
      }

      const aggregateResult=await aggregateForUser(user.id,settings.useActivityForMl);
      if (cancelled) return;
      const cuisine = pickTopCuisine(aggregateResult, taste.preferences);
      setTopCuisine(cuisine);

      const videoResults = await getSuggestedVideos(cuisine);
      if (!cancelled) {
        setVideos(videoResults);
        setLoadingVideos(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user,settings,taste,tasteLoaded]);

  // Business profiles get nudged to pin their own place (grows FUZO's local dataset).
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const supabase = createClient();
    if (!supabase) return;

    (async () => {
      const { data: profileRow } = await supabase.from('users').select('profile_type').eq('id', user.id).maybeSingle();
      if (cancelled) return;
      const isBusiness = profileRow?.profile_type === 'business';
      setIsBusinessProfile(isBusiness);
      if (!isBusiness) {
        setHasPinnedRestaurant(true);
        return;
      }
      const { data: pinnedCard } = await supabase
        .from('food_cards')
        .select('id')
        .eq('user_id', user.id)
        .in('card_type', ['RESTAURANT_VISIT', 'CAFE_VISIT', 'STREET_FOOD'])
        .limit(1)
        .maybeSingle();
      if (!cancelled) setHasPinnedRestaurant(!!pinnedCard);
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

  // Restaurants (FUZO first; Geoapify only on "Show more nearby") near the user's GPS location or saved home area.
  const { loc, recommended, trending, retryGps, setPickedLocation, chooseHomeArea, nearbyOn, nearbyLoading, nearbyError, showNearby } = useNearbyPlaces({
    enabled: tasteLoaded,
    taste,
    radiusKm: settings.discoveryRadiusKm,
    hiddenGems: settings.showHiddenGems,
    luxury: settings.useActivityForMl ? dnaLuxury : undefined,
  });

  // Geoapify search costs money, so it only runs when someone asks for it.
  const moreNearby = (
    <button type="button" className="fz-dash-rail__more" onClick={showNearby} disabled={nearbyLoading}>
      {nearbyLoading ? <Loader2 size={14} className="scout-spin" aria-hidden="true" /> : <Search size={14} aria-hidden="true" />} Show more nearby
    </button>
  );

  const trendsVisible=showTrends && trending.length>0;
  const visible=trendsVisible?trending:recommended;
  const subtitle=taste.preferences.length ? 'Picked for '+taste.preferences.slice(0,3).join(', ') :
    taste.history.size?'Based on your FUZO activity':'Near you';
  const restaurants = () => {
    if (loc.status === 'unavailable') return <div className="fz-dash-notice">Set your location to see restaurants near you.</div>;
    if (recommended === null) return <SkeletonCards />;
    if (recommended.length === 0) {
      return (
        <div className="fz-dash-notice">
          <span>{nearbyOn ? 'No restaurants found nearby yet - try a bigger discovery radius in Settings.' : 'No FUZO restaurants near you yet.'}</span>
          {!nearbyOn && <div className="fz-dash-notice__actions">{moreNearby}</div>}
        </div>
      );
    }
    return (visible??[]).map((p) => <DashPlaceCard key={p.key} place={p} lens="match" />);
  };

  const extras = user ? (
    <div className="fz-tako-more">
      {loc.status === 'unavailable' && <LocationChip loc={loc} onUseCurrent={retryGps} onUseHome={chooseHomeArea} onPick={setPickedLocation} />}

      <NearbyCities
        loc={loc}
        locationSlot={
          loc.status === 'ready' ? (
            <LocationChip loc={loc} onUseCurrent={retryGps} onUseHome={chooseHomeArea} onPick={setPickedLocation} variant="inline" />
          ) : undefined
        }
      />

      <Rail
        key={trendsVisible?'trends':'recommended'}
        title={trendsVisible?'Trending Nearby':'Recommended Restaurants'}
        sub={<>{trendsVisible?'Growing this week':subtitle}
          {trending.length>0 && <> · <button type="button" className="btn btn-link p-0 text-reset align-baseline" style={{font:'inherit'}}
            onClick={()=>setShowTrends(!trendsVisible)}>{trendsVisible?'For you':'Trending nearby'}</button></>}
        </>}
        link={{ href: '/scout', label: 'Scout' }}
        previews={(visible ?? []).map((p) => p.illustrative ? undefined : p.image)}
        extraAction={!trendsVisible && !nearbyOn && recommended && recommended.length > 0 && loc.status === 'ready' ? moreNearby : undefined}
      >
        {restaurants()}
      </Rail>
      {recommended?.some(p=>p.key.startsWith('toronto:')) && <small className="text-muted"><a href="https://open.toronto.ca/open-data-license/">Contains information licensed under the Open Government Licence – Toronto.</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></small>}
      {nearbyOn && <small className="text-muted"><a href="https://www.geoapify.com/">Powered by Geoapify</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></small>}
      {nearbyError && (
        <p className="fz-dash-rail__error" role="status">
          {nearbyError}
        </p>
      )}

      {(loadingVideos || videos.length > 0) && (
        <Rail title="Watch & Cook" sub={topCuisine ? `${topCuisine} on YouTube` : 'Trending recipes'} wide previews={videos.map((v) => v.thumbnail)}>
          {loadingVideos ? (
            <SkeletonCards wide />
          ) : (
            videos.map((video) => (
              <button key={video.videoId} type="button" className="fz-dash-card fz-dash-card--wide" onClick={() => setActiveVideo(video)} aria-label={`Play: ${video.title}`}>
                {video.thumbnail && <img className="fz-dash-card__img" src={video.thumbnail} alt="" loading="lazy" />}
                <span className="fz-dash-card__shade" />
                <span className="fz-dash-card__play">
                  <Play size={18} fill="currentColor" />
                </span>
                <span className="fz-dash-card__body">
                  <span className="fz-dash-card__title">{video.title}</span>
                  <span className="fz-dash-card__sub">{video.channelTitle}</span>
                </span>
              </button>
            ))
          )}
        </Rail>
      )}

      {/* Skipped onboarding questions (client, 2026-10-18). Renders nothing once all done. */}
      <FinishProfileCard where="home" />

      {isBusinessProfile && hasPinnedRestaurant === false && (
        <div className="fz-dash-nudge">
          <div>
            <strong>Your restaurant isn&apos;t pinned yet.</strong>
            <span>Pin your place so FUZO users can find it on Scout.</span>
          </div>
          <button type="button" onClick={() => setIsPinModalOpen(true)}>
            <MapPin size={14} /> Pin it
          </button>
        </div>
      )}
    </div>
  ) : null;

  return (
    <div className="fz-tako-page">
      <TakoAssistant variant="page" extras={extras} />
      <AppDock />

      {isPinModalOpen && (
        <ScoutAddPinModal cardType="RESTAURANT_VISIT" onClose={() => setIsPinModalOpen(false)} onSuccess={() => setHasPinnedRestaurant(true)} />
      )}
      {activeVideo && (
        <VideoPlayerModal title={activeVideo.title} mediaUrl={`https://www.youtube.com/watch?v=${activeVideo.videoId}`} onClose={() => setActiveVideo(null)} />
      )}
    </div>
  );
}
