# Linienjagd · Winnipeg First 4.1

Development branch based on the existing v5 application at 362ccb7. The 4.1 label describes the requested feature set. The v5 path, guest database, cookie, save format and service bindings remain compatible. No production configuration has changed.

## Local verification

Run these commands from the v5 directory with Node 24 and Python 3. The preview uses in-memory SQLite for accounts, browser IndexedDB for guests and the packaged winter schedule. It does not connect to the production account database or Live Worker. Use the displayed loopback address to keep origin checks consistent.

```sh
node --test test/*.test.mjs test/v4/*.test.mjs
node qa/benchmark.mjs
node dev.mjs
```

For an additional DOM integration test, supply LinkeDOM through the LJ_DOM environment variable pointing to its ESM worker module, or install linkedom as a local development dependency. Run `node qa/interactions.mjs`. This uses a map spy, local worker messages, a memory library and simulated offline HTTP. It checks app interactions without a visual browser or external accounts. The simulated clock must be inside the archive for the live fallback case.

## Changes

- The fixed rail covers the tour planner, A-to-B, live board, active challenge, analytics and saves. Account remains in the header. The search lab compares the last completed strategies in the tour planner. Narrow phones use a bottom bar.
- A-to-B uses an independent six-hour timetable search with rounds for each boarding. Forward and reverse searches support up to four pass-through stops. Optional reordering uses a bit mask. Labels and result count are bounded. The search aims for useful alternatives and does not certify optimality. Walking estimates require opt-in. Transfers at the same stop remain available offline. For points off the network, the local fallback uses 1.3 times straight-line distance only with explicit permission. It cannot verify pedestrian access. Accessibility checks cover the vehicle flag only.
- The app shows a maximum of five choices. Saved journeys reopen by querying their parameters and attempting to reselect the saved trips. Following a trip is manual. Live predictions can flag a threatened connection and suggest replanning. A missed ride is excluded from the next search. No persistent GPS history is needed.
- Statistics show scheduled coverage, time components, walking, approximate bus distance, ride extremes and transfer reserve. Scrub the chart or use the keyboard to choose the map leg. Recorded confirmations and forecast samples are reported separately. A replan scopes time and distance to the new suffix.
- The challenge search can return a verified candidate early. The 72-line example passes the same validator as new solutions. Cancellation of a skipped ride leaves challenge state intact. Older saves without history fields remain supported.
- The service worker caches local application files, GTFS and route geometry. Live board fallback lists up to three hours of scheduled departures. Street tiles, address queries, live predictions, remote routing and synchronization require connectivity.
- The archive uses Manitoba's UTC−5 offset throughout. See [Manitoba time change](https://www.gov.mb.ca/timechange/). Review date limits, time zone rules and OTP graph validity together before replacing the archive.

## Integration and release checks

Use the example Wrangler file only with an isolated database and test service. Bundle the Worker entry and routing.mjs together. DB and LIVE keep their previous roles. The optional RATE binding limits requests. Configure the namespace separately per environment. No schema migration is required. Never reuse production database writes in tests.

For street routing provide a separate OpenTripPlanner 2 instance with the GTFS GraphQL planConnection API. Build a graph from the exact packaged GTFS archive and a Winnipeg OpenStreetMap PBF. The OTP feed ID must match OTP_FEED. The optional script in routing/ prepares and serves the graph locally. The dev server accepts OTP_URL=http://127.0.0.1:8080/otp/gtfs/v1 and OTP_FEED. In a remote environment configure an HTTPS endpoint and an optional OTP_TOKEN secret. Only the selected stop IDs or coordinates and relevant search parameters are sent. Optional waypoint reordering always uses local search. The municipal address search sends a query on explicit submission to [City of Winnipeg Addresses](https://data.winnipeg.ca/City-Planning/Addresses/cam2-ii3u). Live data, address responses and OTP have contract tests with fixtures. Check actual response formats before release.

Release checks still needed include a physical iPad and phone, keyboard and screen reader review, reduced motion, real street crossings, real OTP and municipal responses, an authenticated D1 cross-device session, live data freshness and production latency. Test with fresh and previously populated service worker caches. For rollback use the previous Worker and asset version together, preserving the database. No migration or automatic release is part of this branch.

## Previous release notes

# Linienjagd 5.0

[Winnipeg planner and tracker](https://linienjagd-lab.timfreund1003.workers.dev/)

This release lives in v5 and deploys to the existing linienjagd-lab Worker. It leaves the v3 city planner and the linienjagd-live Worker intact. The browser uses local scripts, a pinned Winnipeg timetable and Leaflet with online OpenStreetMap tiles. The network geometry, timetable and application bundle are available after the first successful service worker installation. Live predictions and cloud sync require a connection. The vehicle animation is a preview.

## Running and testing

Run the following from v5 with Node 24 and Python 3. The test suite uses a local SQLite database. No account or API key is required for these tests.

```sh
node --test test/*.test.mjs test/v4/*.test.mjs
node bench.mjs '{"ms":8000}' run.json
cat public/gtfs-*.bin > /tmp/linienjagd-winnipeg.zip
python3 test/v4/replay.py /tmp/linienjagd-winnipeg.zip run.json
```

The independent Python checker covers ordinary fixed-timetable plans. The JavaScript replay checker also understands existing credit, breaks and blocked trips. The reference test verifies the saved 72-line tour and rejects a stricter transfer setting. The browser compares E0, E1 and E2 in automatic mode, checks distinct candidates against the imported schedule and retains up to three. The scheduled scan uses greedy seeds, bounded beams and local suffix repairs with a cooling acceptance threshold. An A* search on small networks is bounded by time and memory. There is no general optimality guarantee. Coverage is primary and the chosen preference breaks ties.

The 29 December reference is an offline calculation from Unicity #20245, 06:00 to midnight. It combines a prefix prioritizing limited-service routes with a separate search of the remaining timetable after the morning and afternoon trips. It took longer to find than the interactive time budget. Identical service patterns can reuse it only after another replay. The 91 rides cover 72 lines with 6,885 m of estimated walking, up to 400 m per transfer at 4 km/h, plus three minutes for transfers. Two have zero extra margin. The estimate cannot verify barriers, crossings, weather or delays. On-Request lines 101–112 are excluded.

## Deployment

The folder public is the static asset directory. Use worker.mjs as the ES module Worker and run it before static assets with the ASSETS binding. Bind the existing linienjagd-live service as LIVE and the linienjagd-challenges D1 database as DB. Apply schema.sql once. The Winnipeg API credential remains on the Live service. Increment the cache version in public/sw.js when changing the bundle. Reload after closing older tabs to activate a new cached version. Never commit account codes, browser exports or credentials.

Guest challenges use IndexedDB. Cloud accounts use random private sign-in codes, server-side hashes, 30-day revocable cookies and per-account revision checks. Codes have no email recovery. The service stores challenge data without end-to-end encryption. Deleting an account removes its database records. A disconnected device may still have a local copy. Sessions in an untrusted browser should be signed out.

## Data

Winnipeg Transit feed from https://gtfs.winnipegtransit.com/google_transit.zip, archived 14 December 2026, valid 13 December 2026 through 10 April 2027. Concatenate the three numbered binary chunks to reproduce the ZIP. SHA-256 is 383cc9f6c3932f06266db1e001a567edd2fce4757be5b6c5fe3d9a637183ac90. See public/LICENCE.txt and public/THIRD_PARTY_NOTICES.md. To update the archive, review service dates, update the checksum, revalidate the example and regenerate its paths and the fallback network with preview.mjs from a result containing options and itinerary.
