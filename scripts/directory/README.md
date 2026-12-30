# Toronto imports

The review file is an admin input. It is never loaded into the public application bundle. Applying the migration creates an empty private queue. It does not publish candidates.

## Admin workflow

1. Apply supabase/migrations/20261229020000_directory_imports.sql after the Phase 8 migrations using the normal Supabase migration workflow. Sign in with a FUZO app admin account.
2. Open /admin/restaurants → Toronto restaurant imports. Select toronto-review.json and choose **Stage for review**. Requests contain at most 100 candidates. If interrupted, submit the same file again. Existing queued, approved and rejected IDs are skipped, never replaced. Check the counts for duplicate and invalid records.
3. Review the address, map coordinates, DineSafe ID, source, tags and hours against current venue information. A passing inspection alone cannot confirm that a restaurant still operates. Food counters and multiple businesses at one address merit extra review. Inferred cuisine tags and OSM hours are suggestions. No customer ratings, owners, verified badges or authentic venue photos are assigned by import.
4. Select up to 25 reviewed rows. Publish confirmed listings, save uncertain ones as hidden drafts for editing in the existing directory, or reject them. Use the optional note for the decision. The queue retains the original payload, timestamps, reviewer ID and decision. The history records the decision at import, not later changes to the public listing.
5. Check for new closures before publishing. This additive importer deliberately does not overwrite, unpublish or reopen earlier records. Correct or hide existing listings in the directory. A stale pending record can be rejected. Rejected IDs remain blocked on subsequent runs.

## Produce a new review file

From the project root with Node 24, run these commands in order.

```sh
node scripts/directory/fetch.mjs
node scripts/directory/fetch.mjs --osm
node scripts/directory/prepare.mjs --limit=1500
```

The first command pages through [Toronto DineSafe](https://open.toronto.ca/dataset/dinesafe/) in ID order. It aborts on incomplete pages or a changing total. The second collects restaurant and fast food tags from OpenStreetMap via Overpass. It logs regional failures. For targeted retries, supply --osm --extend --box=south,west,north,east with numeric coordinates. Use prepare.mjs --no-osm to explicitly build without that cache. Source caches are ignored by Git. Archive a prior review file before regenerating if needed. The generator writes a maximum of 10,000 rows per file and leaves the launch snapshot unchanged.

The included file uses 135,513 inspection records from 2026-12-29 and 8,173 OpenStreetMap venues from the Phase 6 central Toronto snapshot and regional queries completed on 2026-12-30. It reconciles old and current IDs, excludes the original 100 IDs, and keeps the latest passing inspection within 365 days. Same-day conflicts favour exclusion. Toronto bounds are a coarse check. Name and address normalization and proximity checks suppress likely duplicates while retaining branches at different street numbers. Exact normalized names and one matching venue within 50 metres are required for OSM enrichment. Complex schedules stay unknown. Rows with usable hours and cuisine tags sort first, then recent inspections. Publication repeats validation and duplicate checks against the directory, including hidden entries. A stale or conflicting selection rolls back the entire review action.

## Validation

Run node --test scripts/directory/pipeline.test.mjs for transformation tests. Run node scripts/directory/import-check.cjs with @electric-sql/pglite available to exercise staging, replay, permissions and growth past 1,000 records in memory. The import test uses the review file and the database clock, so regenerate expired candidates before testing a new batch. The Phase 7 Chrome fixture in scripts/map-pilot/directory-check.mjs tests the 1,500-row upload, approval and paged discovery.

## Attribution

Contains information licensed under the [Open Government Licence – Toronto](https://open.toronto.ca/open-data-license/). OpenStreetMap-derived data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Retain attribution and source URLs with exports.
