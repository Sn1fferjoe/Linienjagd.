# Linienjagd 3.0

[Planner](https://linienjagd-live.timfreund1003.workers.dev/) · [Winnipeg challenge](https://linienjagd-live.timfreund1003.workers.dev/?challenge=winnipeg) · [Live Winnipeg tracker](https://linienjagd-live.timfreund1003.workers.dev/live) · [Classic planner](https://linienjagd-live.timfreund1003.workers.dev/classic/)

The challenge link selects Tuesday, 29 December 2026 at 06:00 local time from Eastbound Unicity at Unicity Hub, stop 20245. The initial 18 hours run to midnight. Change the duration to include later services, up to 24 hours in total. The planner uses 4 km/h and a 3-minute buffer. Start with the published connections. Enabling estimated walks can add options, but every estimated link needs a pedestrian check.

## Runtime

- The public entry point is the existing Cloudflare Worker `linienjagd-live`. `build.mjs` packages local assets, the catalog and the original live API. `server.mjs` serves the planner, resolves city names and streams allowlisted schedules under the same origin. `/health` reports the release and directory size. It does not check every upstream.
- `/planer/` redirects to the new home. `/live` preserves Winnipeg stop search, nearby stops, departures and the browser's line checklist. `/classic/` uses the original planner pinned at `06a8a0c`. It retains the earlier advanced integrations. Keep its feed proxy and pinned revision available. Static GitHub Pages and the older Python and gateway files remain independently usable.
- Directory entries come from the repository's Mobility Database snapshot and explicit Winnipeg and Berlin-Brandenburg entries. Update and review `feeds.json` before rebuilding to change catalog coverage. 1,094 place labels and 1,488 source IDs are search entries. They include regions. Coverage, dates, availability and licensing depend on the operator. A query uses a single feed, which may contain several agencies. The API accepts a catalog ID only. Manual ZIPs stay in the browser.
- `thread.js` downloads in a dedicated Web Worker with a short browser cache. It reuses the ZIP across date changes, and terminating the worker cancels computation. `gtfs.mjs` inflates CSV incrementally and retains compact stop events for relevant services. `search.mjs` indexes departures and arrivals by second and scans them in order. It retains a bounded set of alternatives per vehicle and stop and uses coverage bitsets. A first pass can favor infrequent and early-ending lines. Later passes vary the weights for missed lines. The search returns up to three distinct journeys, replayed against the schedule and transfer checks. The order favors more covered route IDs, earlier arrival, fewer rides and then less walking.
- A full enumeration is impractical on these datasets. An earliest-arrival label alone can lose useful journeys with different sets of covered lines. The bounded scan trades completeness for response time. A result is a feasible candidate under its stated assumptions. An unsuccessful search leaves feasibility unresolved.
- A line counts only after boarding and alighting at distinct stops on the same trip in the right order. Results use scheduled agency-local times, including calendar exceptions, previous and next service dates and hours past 24. Route IDs, not route names or nearby stops, define coverage. Winnipeg 101–112, identified flexible services and non-exact headways are excluded. Route eligibility includes all selected modes on the day, including lines missed by the start time. Adjacent-day additions must fit the time window.
- `map.mjs` draws the selected itinerary using Leaflet Canvas. The preview comes from Winnipeg Transit open data, trip 12 and its published shape on the December feed. Run `python v3/preview.py <that-archive.zip>` to regenerate it. IDs must be reviewed before changing feeds. Missing shapes produce dashed stop order, with a warning. Walks are schematic. The route and timeline remain available while map tiles load. The current results live in the tab and can be saved as JSON. There is no centralized journey history.

## Limits

The planner supports one agency time zone per feed. It uses a service clock with 86,400-second day offsets. Clock changes for daylight saving time require manual checks. Supported paths include same-stop changes and direct published links. Multi-hop station pathways, all possible trip-specific transfer types and guaranteed accessible pedestrian routing are outside this release. The optional walk estimate uses 1.3 times straight-line distance. It cannot detect fences, rivers or street crossings. The optimizer does not adjust for live delays. Use the separate live tracker to check departures.

The archive ceiling is 160 MB compressed. Individual entries, stop times, expanded schedules and generated walk links have limits. Large feeds may still exceed a tablet's memory. Processing happens in a client worker. The time budget applies to the search loop. Download, graph preparation, shape matching and display add time. Providers may change their links or remove past dates. Respect each operator's terms and the [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/). Use a suitable tile provider before a high-traffic launch.

## Local checks

Use a recent Node.js with native fetch, Web Streams and ES modules, plus Python 3.11 or newer. No npm runtime packages are needed. Run from the repository root.

```sh
npm test
python -m pip install -r requirements.txt pytest httpx
npm run test:backend
npm run dev
```

The local server listens on loopback port 8787. It has no production secret. For the optional browser check install Playwright and its Chromium browser in a development environment. The check expects the December 2026 Winnipeg feed to remain available.

```sh
REPORT_FILE=result.json node test/browser.cjs https://linienjagd-live.timfreund1003.workers.dev
curl -fL https://linienjagd-live.timfreund1003.workers.dev/api/feed/winnipeg -o wp.zip
python test/check_winnipeg.py wp.zip result.json
node test/benchmark.mjs wp.zip 20245 0 4000
node test/benchmark.mjs wp.zip 20245 400 8000
```

## Deployment and recovery

Run `npm run build` to generate `dist/worker.mjs`. Use `wrangler.live.toml` for the production site. The top-level `wrangler.toml` targets the earlier gateway. Keep the existing Cloudflare secret binding `WPG_KEY` and never supply its value in source. When uploading a Worker version, inherit that binding and check its name and type before switching traffic. The December release was deployed through the Cloudflare API. A push to GitHub alone is not a verified deployment mechanism.

To restore the original site, open Workers & Pages, select `linienjagd-live`, open Deployments and roll back to version `dddddbe0-3446-4c81-95ad-799f26db9da4`. Verify the root, `/planer/` and the stop schedule API. The repository backup branch is [rollback/pre-v3-06a8a0c](https://github.com/Sn1fferjoe/Linienjagd./tree/rollback/pre-v3-06a8a0c). The production release version is `384687b9-18ac-4608-a703-9a16253d19cd`. No persistent data migration is required.

See [release checks and design notes](QA.md) for measurements and outstanding validation.
