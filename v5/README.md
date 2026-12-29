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
