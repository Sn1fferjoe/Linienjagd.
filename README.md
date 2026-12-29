# Linienjagd 3.0

[Open the planner](https://linienjagd-live.timfreund1003.workers.dev/) · [Winnipeg on 29 December 2026](https://linienjagd-live.timfreund1003.workers.dev/?challenge=winnipeg) · [Live departures](https://linienjagd-live.timfreund1003.workers.dev/live)

The deployed application is in [v3](v3/README.md). Run `npm run dev` for local development and `npm test` for the planner and legacy checks. See [benchmarks and limitations](v3/QA.md). Use `wrangler.live.toml` for the live Worker.

The original app and gateway remain in this repository for compatibility. The following notes document that earlier setup.

---

# Linienjagd 2.0 – City-first GTFS discovery & route optimizer

This package upgrades the existing Linienjagd browser application rather than replacing its routing engine. The frontend remains static-hosting friendly (GitHub Pages), while city discovery and safe GTFS downloads are handled by a small Python API behind a narrow Cloudflare Worker gateway.

## What is included

- Existing GTFS/Web Worker route engine, local IndexedDB ZIP cache, route validation, line selection, Leaflet map, timeline, copy/export, and preserved fixed Winnipeg/VBB feed plus VBB realtime endpoints.
- New city search through Photon / OpenStreetMap.
- Primary feed discovery through the public Mobility Database v2 CSV catalog (`feeds_v2.csv`). Feed metadata is refreshed server-side; current download URLs are looked up at request time.
- Optional Transitland v2 fallback. This is disabled unless `TRANSITLAND_API_KEY` is supplied server-side.
- Server-side download size limits, HTTPS-only public host validation, redirect validation, ZIP path checks, compression-ratio limits, ZIP structure validation, and GTFS core-file checks.
- Cloudflare Worker with a fixed endpoint allowlist. It does not accept arbitrary target URLs and is not an open CORS proxy.
- Optional Cloudflare D1 metadata-response cache; no database is required for the basic deployment.
- Python unit tests and JavaScript syntax checks.

## Architecture

```text
GitHub Pages (index.html + existing app.js + route Worker)
      |
      | HTTPS / fixed paths only
      v
Cloudflare Worker (CORS allowlist + optional D1 cache)
      |
      v
Render FastAPI service
      |-- Photon / OpenStreetMap: city geocoding
      |-- Mobility Database v2 CSV: primary GTFS source catalog
      |-- Transitland v2: optional fallback, API key required
      `-- Server-side ZIP fetch + validation
      |
      v
Browser downloads validated ZIP -> IndexedDB cache -> existing GTFS Web Worker -> route search
```

The existing browser-side GTFS engine remains responsible for converting GTFS into its connection graph and running the route-coverage heuristic. The backend validates and transports the feed; it does not send the entire timetable through a JSON API.

## Local checks

Requirements: Python 3.11+ and Node.js 20+.

```bash
python -m venv .venv
# Windows: .venv\\Scripts\\activate
source .venv/bin/activate
pip install -r backend/requirements.txt pytest
npm test
```

Run the API locally:

```bash
cd backend
uvicorn app.main:app --reload --port 8000
```

Serve the frontend from the repository root (not `file://`):

```bash
python -m http.server 8080
```

For local development, use the same deployed Cloudflare Worker URL in the Worker field; that exercises the same API path as production. The production flow is GitHub Pages -> Cloudflare Worker -> Render.

## Deployment, one time

### 1. Deploy the Python API to Render

1. Push this folder to a GitHub repository you control.
2. In Render, create a **New Web Service** from that repository.
3. Set the service root directory to `backend`.
4. Runtime: Python. Build command: `pip install -r requirements.txt`.
5. Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`.
6. Health check path: `/health`.
7. Deploy and copy the generated `https://...onrender.com` service URL.

The root `render.yaml` contains the same service definition for Blueprint deployment. No database is required for a basic launch. The server caches the catalog/geocoding in process memory; this cache is repopulated after a cold start. Render's free instances may spin down when idle and their local filesystem is ephemeral, so the first API request after inactivity can be slow. A persistent disk or paid plan is not enabled or required by this package.

### 2. Deploy the Cloudflare Worker

1. Install Wrangler locally: `npm install --save-dev wrangler` (or use Cloudflare's dashboard editor).
2. In the repository root, run `npx wrangler login`.
3. Create a shared gateway secret, for example `openssl rand -hex 32`. Add it to Render as `GATEWAY_TOKEN` and to Cloudflare Worker as secret `BACKEND_GATEWAY_TOKEN`. Both values must match. This prevents direct unauthenticated calls to the Render API.
4. Set the backend URL as a Worker variable. Dashboard: **Workers & Pages -> linienjagd-api -> Settings -> Variables and Secrets**. Add `BACKEND_URL` = your Render service URL, without a trailing slash.
5. Set `ALLOWED_ORIGINS` to your GitHub Pages origin, e.g. `https://ACCOUNT.github.io` (for a project page, this is still the site origin). During first testing it may be left empty because the gateway only exposes fixed read-only city/feed endpoints; it never forwards arbitrary URLs. Restrict it before public use.
6. Deploy from the repository root: `npx wrangler deploy`.
7. Open `https://YOUR-WORKER.workers.dev/health`. A successful response has `ok: true`, `service: "linienjagd-feed-proxy"`, and `backendReachable: true`. The frontend rejects a Worker-only response if the Python backend is missing.

The Cloudflare Worker is deliberately not a general-purpose proxy. It only forwards `/api/cities/search`, `/api/feeds/search`, `/api/feeds/{id}`, and `/api/feeds/{id}/download` to the fixed `BACKEND_URL`. The original built-in `/feed/winnipeg`, `/feed/vbb`, and `/rt/vbb` paths remain fixed, hard-coded upstream routes for compatibility.

### 3. Optional D1 cache

The app works without D1. For a persistent cache of small search responses:

```bash
npx wrangler d1 create linienjagd-meta
```

Copy the `database_id` printed by Wrangler. Add this binding to `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "linienjagd-meta"
database_id = "PASTE_THE_ID_FROM_WRANGLER_HERE"
```

Then create the table:

```bash
npx wrangler d1 execute linienjagd-meta --remote --file=./db/schema.sql
npx wrangler deploy
```

D1 is optional and uses Cloudflare's free allowance within current limits. Check Cloudflare's current pricing/quotas before enabling any product or exceeding free limits. No paid plan is configured by this project.

### 4. Publish the frontend on GitHub Pages

Publish these files from the repository root (do not publish only `index.html`):

- `index.html`, `app.css`, `app.js`, `city-search.js`
- `linienjagd-worker.js`, `linienjagd-realtime.js`
- `jszip.min.js` (and `linienjagd-vendor/jszip.min.js` as a fallback)
- `assets/logo.svg`

The `backend/`, `worker/`, `db/`, and documentation folders can remain in the same repository. In GitHub, enable **Settings -> Pages -> Deploy from a branch** and select the branch and `/ (root)` folder.

Open the published website, expand **Verbindung & optionale Einstellungen**, paste the Worker URL, and press **Verbindung speichern & testen**. Once the health check passes, type a city name, select the correct location, choose its transit provider/feed, and the download starts automatically.

## Transitland fallback (optional)

The primary Mobility Database CSV catalog requires no API key for its public download. Transitland's current v2 REST API requires an `apikey` header and applies plan quotas. It is therefore disabled by default. To enable it, add `TRANSITLAND_API_KEY` as an environment secret in Render. Do not put that key into frontend JavaScript, HTML, GitHub, or `wrangler.toml`. Transitland feed archive downloads are disabled by default because the archive endpoint is plan-restricted. Only enable `TRANSITLAND_ALLOW_ARCHIVE_DOWNLOADS=true` after confirming that your own Transitland plan includes downloads and the feed license permits redistribution. The app never upgrades a plan or enables paid products itself.

## Data limits and diagnostics

Default server limits are 150 MB compressed ZIP, 1.8 GB uncompressed contents, 50,000 archive entries, and a maximum compression ratio of 500:1. Tune them with Render environment variables only after considering memory and abuse risks. Downloads run with a bounded concurrency of three. The API reports distinct HTTP errors for missing, restricted, oversized, malformed, or unavailable feeds. Invalid or incomplete files are not saved to the browser cache.

GTFS validation requires `stops.txt`, `routes.txt`, `trips.txt`, and `stop_times.txt`, plus at least one of `calendar.txt` or `calendar_dates.txt`. `agency.txt` can be conditional in GTFS; the existing route engine uses a default agency when `agency_id` is omitted. Optional files such as `frequencies.txt`, `transfers.txt`, `pathways.txt`, and `shapes.txt` are handled only to the extent supported by the preserved browser engine.

## Tests and what is not yet verified

`npm test` runs JavaScript syntax checks and offline backend unit tests. The unit tests cover catalogue matching fixtures for Winnipeg, Berlin, Toronto, and London; country filtering; protected feeds; and valid/invalid ZIP structures. They do **not** prove that every live operator currently publishes a downloadable feed, nor do they execute a deployed Render/Cloudflare/GitHub Pages round trip. A live end-to-end test must be run after you deploy the Worker and backend, because this workspace has no authenticated access to your Render or Cloudflare accounts.

For a selected VBB catalog feed, the existing optional VBB realtime decoder is also used when the service date is today in the feed timezone.

The browser route optimizer is heuristic. It returns a best-found coverage route and validates the result, but it does not prove a global mathematical optimum. The map uses `shapes.txt` geometry when available and draws selected walking transfers as dashed connectors. Without valid shape geometry it falls back to schematic stop-to-stop segments; it is not road-accurate pedestrian navigation.

## Current public references

- Mobility Database catalog: <https://github.com/MobilityData/mobility-database-catalogs>
- Mobility Database v2 feed CSV: <https://files.mobilitydatabase.org/feeds_v2.csv>
- Transitland Feeds API: <https://www.transit.land/documentation/rest-api/feeds/>
- Transitland API access: <https://www.transit.land/documentation/rest-api/>
- GTFS Schedule Reference: <https://gtfs.org/documentation/schedule/reference/>
- Cloudflare Workers pricing/limits: <https://developers.cloudflare.com/workers/platform/limits/>
- Render free services: <https://render.com/docs/free>

## Live catalogue check (26 December 2026)

These are catalogue observations, not successful end-to-end downloads performed by this workspace:

- **Winnipeg:** official Mobility Database entry `mdb-717`, 72 bus routes, current service beginning 13 December 2026; the catalog reports a 4.25 MB ZIP. [Feed record](https://mobilitydatabase.org/feeds/gtfs/mdb-717)
- **Berlin / VBB:** official entries include `mdb-782` (1,273 routes; service 23 December 2026 through 11 December 2027; latest archive about 73.78 MB compressed / 574.66 MB expanded) and `mdb-3233` (1,275 routes). [mdb-782](https://mobilitydatabase.org/feeds/gtfs/mdb-782) · [mdb-3233](https://mobilitydatabase.org/feeds/gtfs/mdb-3233)
- **Toronto / TTC:** official `mdb-732`, 224 routes; current service begins 20 December 2026; latest catalog archive about 49.28 MB compressed / 326.93 MB expanded. [Feed record](https://mobilitydatabase.org/feeds/gtfs/mdb-732)
- **London:** the official BODS London regional GTFS is public but reported at about 301 MiB, above this build's default 150 MB download ceiling. The national BODS aggregate is much larger. The dedicated Transport for London feed currently listed in Transitland declares a query-parameter token requirement, so it is intentionally not treated as a public no-credential download. London is therefore **not verified as an automatic import** in this build. [BODS London source](https://data.bus-data.dft.gov.uk/timetable/download/gtfs-file/london/) · [Transitland TfL feed details](https://www.transit.land/data/feeds/f-transport~for~london)

The four-city automated test uses synthetic catalog fixtures to test matching and filtering logic. It does not turn the London entry into a live download test and does not validate route completeness for any city.
