# Scout Toronto pilot

Run `npm ci` at the repository root, then `node scripts/map-pilot/server.mjs`. Visit http://127.0.0.1:4173. This standalone preview runs independently of Next.js. No Supabase writes, user tracking or production route. OpenFreeMap needs network access.

The bundled snapshot contains information licensed under the [Open Government Licence – Toronto](https://open.toronto.ca/open-data-license/). [DineSafe](https://open.toronto.ca/dataset/dinesafe/) records are inspection data, not confirmed active businesses. Run `node scripts/map-pilot/seed.mjs` to replace the snapshot. It uses name keywords and a central Toronto bounding box, collapses shared coordinates and samples by longitude. This biases the mix (especially pizza and sushi) and can omit co-located businesses. Verify venue type, active status, addresses and pin positions before publishing. Retain provider and establishment ID separately from FUZO IDs.

Optionally start the server with GEOAPIFY_API_KEY set in the process environment. The nearby button queries up to 20 restaurants within 1 km of the map center. The limit of 20 calls per server run is for local testing only. Results replace the sample view temporarily. Compare named matches and missing or misplaced venues in several neighbourhoods before deciding coverage. Never persist external results without checking terms.

With Chrome installed and the server running, run `node scripts/map-pilot/check.mjs` for desktop and mobile smoke tests. The final nearby click makes one live request if configured.

## Pre-migration audit (historical, source only)

- src/app/layout.tsx injects the Google script and health checks. ScoutView, mapPins, ScoutAddPinModal, LocationChip, LocationPickerModal and ProfileFoodMap rely on map globals or Google types.
- Trace placesService, useScoutDirections, recommendationService, LocationStep, NewRestaurantForm, useAiFill, RestaurantDashboardTab and the places and directions routes before switching providers. Check photo helpers, saved items and outbound navigation separately. Preserve Gemini and YouTube limits.
- The 20261014010000 restaurant photos/visits migration uses g: keys and place_id joins for visits and gallery eligibility. Keep old associations intact. Do not insert Toronto or Geoapify IDs into Google fields. Inventory stored coordinates, photos, addresses, saved pins and references by provenance before any backfill. No live database access was used.

## Phase 2

Use Node 24 for the standalone pilot (native TypeScript stripping). Select a blank map point to drop a blue pin, or use Locate me. The pilot imports the same freeMap.ts controller as FreeMapView. The React component needs a parent with a defined height. Use onReady to fit results, onSelect for stable pin IDs and onPick for coordinates. Pass route as an ordered array of latitude/longitude points. Keep OpenFreeMap attribution visible.

Use geoQuery from src/lib/maps/geoClient.ts for nearby, geocode, reverse and route requests. Create one addressSuggestions instance per input and cancel on cleanup. Display Geoapify and OpenStreetMap attribution alongside results. Geoapify IDs are namespaced and must not be stored in Google place_id columns.

The Next.js POST /api/geo endpoint requires a signed-in non-guest session, server-only GEOAPIFY_API_KEY and SUPABASE_SERVICE_ROLE_KEY, the public Supabase configuration, and the existing consume_google_quota RPC. The separate geoapify bucket limits requests to 60 per user and 2700 total per UTC day. These are request caps, not a credit guarantee. Long routes may consume additional credits. The pilot's separate local cap does not use this bucket. Address searches are Canada-only. Routing accepts drive, walk or scooter for endpoints within one degree of each other.

Run node --test scripts/map-pilot/provider.test.mjs for offline provider checks.

## Phase 3 — Scout

The app route /scout now uses MapLibre and OpenFreeMap. Normal operation reads Supabase venues. Optional nearby results, address lookup and routing use /api/geo. External navigation links open only on user request. Food along the way filters the currently loaded, filtered restaurants within 500 m of the route, so distant sections may be empty.

The radius applies to directory records (87 within the initial 5 km). See Phase 5 below.

To reproduce browser tests in PowerShell with no live account, use a fresh shell with the following process-local settings and no production credentials.

    $env:NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:54321'
    $env:NEXT_PUBLIC_SUPABASE_ANON_KEY='local-preview'
    npm run dev -- --hostname 127.0.0.1 --port 3017

In a second shell run node scripts/map-pilot/scout-check.mjs. Chrome loads real tiles, intercepts local Supabase calls and simulates GPS, Geoapify failures, routes, and a successful search. Run a separate signed-in staging check with real keys before releasing.

## Phase 4 — Other screens

Profile uses MapLibre for the world map and individual locations. Dashboard, Tako, Create, profile settings, and business onboarding share the map picker and Geoapify adapter. The picker accepts browser GPS or a selected pin without a Geoapify key. If address lookup fails it returns the coordinates. Searching without GPS uses Canadian name search.

The Google Maps loader, npm packages, photo proxy, Places and Directions routes are removed. Google Maps links remain for explicit external navigation. Gemini and YouTube use separate keys. Existing Google place IDs are retained for legacy relationships only. New external selections supply location details without assigning ownership or writing a provider ID into place_id. For posts, selecting a FUZO restaurant or community listing retains the respective internal ID. A new external-only selection has no verified FUZO link.

Before release, check signed-in search, draft edits and restaurant associations in staging. Keep the Geoapify and Supabase service keys server-only. Remove old map credentials from deployment settings and disable unused Google Maps Platform APIs after cutover, checking whether any keys are shared with other clients. No production configuration is changed by the local migration.

## Phase 5 — Toronto directory

Apply supabase/migrations/20261228000000_restaurant_directory.sql through the normal migration workflow. It seeds 100 unverified DineSafe listings with stable toronto: IDs. Review each venue before launch. Set visible to false to withdraw a row. The app respects empty database results. Without Supabase or before the table exists, it uses toronto.json. A disconnected development server can also use this snapshot. Regenerating the snapshot affects this fallback. Add reviewed changes through new migrations.

Scout and Tako use the selected radius. Create and business listing search try local results before Geoapify. The first release reads up to 1,000 directory candidates per bounding box or name-only search. Move filtering and ranking into a paginated database query before expanding beyond that size.

## Phase 6 — Restaurant details

Apply 20261228010000_directory_details.sql after the Phase 5 migration. It requires the existing is_app_admin function and Supabase Storage. It creates a public directory-photos bucket for approved images only. Removing a photo from a listing unlinks it. To revoke the public URL, remove the object in Storage too.

Open /admin/restaurants as an app admin. Search or add a branch using its street address and latitude/longitude. Enter cuisine tags and a weekly schedule in Toronto time. Each day supports a single continuous service, including overnight. Unselected days are closed once a schedule is supplied. Use “Mark hours unknown” for unresolved or split schedules. Use public source references only. Save hidden to review, then publish. Published changes appear when clients fetch the area again.

The initial 100 records include 88 weekly schedules. One reported closure at 750 College St is hidden pending review. Cuisine tags are editorial classifications based on names and public listings. They need confirmation. Restaurant images are illustrative project assets until replaced with approved photos. They are excluded from galleries, saved snapshots and shares.

Each schedule in details.json includes a source URL. OSM-derived schedules are identified by their node links. © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Hours are snapshots, may change and exclude holiday exceptions. Review sources before publishing. Keep seed IDs stable when expanding the directory.

Run node scripts/map-pilot/directory-check.mjs with the local preview settings above, with port 54321 unused. It runs a temporary mock Supabase API, checks the seed against the SQL and exercises admin listing, image upload, editing and publishing. Do not run against a live project.

## Phase 7 — Ownership and branch contributions

Apply 20261229000000_directory_community.sql after the Phase 5 and 6 migrations and the existing FUZO onboarding migrations. It requires Supabase Auth and Storage. The directory_discovery view is the public read model for live listings, verified owner links and branch rating summaries. Earlier installations retain Phase 6 read-only discovery until this migration runs.

1. A business account opens a restaurant on Scout, chooses Overview → Claim this restaurant and submits its relationship and a business contact. The Dashboard shows claim history. Do not include documents or sensitive credentials in claims. Use the existing business verification flow for documents.
2. An admin checks the specific branch independently, verifies the account through /admin/verification, then reviews ownership under /admin/restaurants → Ownership claims & community moderation. Approval requires a different account from the claimant. Revocation removes the profile link. Account verification and branch ownership remain separate. Verified owners manage their public profile, menus and gallery in their existing Dashboard. FUZO admins maintain the canonical directory address and listing.
3. A member opens Reviews or Photos to add, edit or delete one contribution per branch. Photo-only contributions do not change ratings. Branch reviews stay with the branch across ownership changes. The owner profile links back to each branch and keeps its existing profile-wide ratings separate.
4. Admins can remove contributions in the same queue. Photos in branch-photos use signed links valid for one hour. Published contributions are public. Already issued links may continue working until expiry if storage cleanup fails. Moderation removes the database record first.

Run node scripts/map-pilot/directory-check.mjs with the Phase 5 loopback test settings. Run node scripts/map-pilot/ownership-check.cjs with @electric-sql/pglite available in the test environment for isolated SQL checks. These fixtures simulate Supabase services. Validate real signed-in roles, PostgREST relationship queries, storage and existing policies on staging before launch.

## Phase 8 — Discovery ranking

Apply 20261229010000_restaurant_trends.sql after Phase 7. Existing branch contributions use their last known update time as the initial publication timestamp. New edits keep the original timestamp. The restaurant_trends view exposes only a restaurant key and momentum. Trends require at least three distinct contributors in the last seven days and growth over the preceding seven days. Four- and five-star reviews and standalone branch photo posts count. No sample activity is inserted.

Tako and Scout share restaurantRanking.ts. Default order uses the current search centre, known opening status, ratings weighted by review count, selected cuisines, match sensitivity and the hidden gems and trending preferences. The Scout percentage is a relative ranking score, not a probability. Explicit Distance and Top Rated sorts keep their original meaning. Geoapify results remain optional and come after FUZO in default discovery.

Cuisine Preferences in profile settings supplies explicit preferences. When activity personalization is enabled, the ranker also reads up to 100 recent records per source for the member’s saved restaurants, published food cards, profile reviews and rated branch contributions. Activity reads are skipped if the setting is unavailable or off. Neither saves nor private preferences feed public trends. The trend switch appears in the existing Tako restaurant row only for eligible nearby results.

Run node --test scripts/map-pilot/ranking.test.mjs and the Phase 7 SQL and Chrome checks. The UI fixture includes two local restaurant choices and an out-of-radius control and checks cuisine ranking with activity disabled at desktop and mobile widths.
