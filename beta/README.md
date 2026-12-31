# Linienjagd 5.1 · Assist Ultra

Development build in `beta/`. No deployment or data migration on a remote instance is part of this change.

## Local checks

Use Node 24. Run `npm test` for the account, assistant, timetable and routing suites. The test suite uses built-in SQLite, the bundled feeds and stubbed inference. Run `python3 -m http.server 8080 --directory public` for a static preview. For the optional agent, use `npm ci` followed by a **local** Wrangler runtime with `wrangler.local.jsonc` and initialize its local D1 database with `schema.sql`. This configuration omits AI and live bindings. The local client falls back to text commands. It makes no paid inference calls.

## Scope

- Assist supports German and English input. Try “Von Unicity nach Polo Park um 8”, select both places, compare in chat, then ask “30 Minuten später”. “Map then stats” queues separate previews. Each action requires an explicit selection. Routes come from the timetable worker. Only that worker determines times and coverage. The classic Winnipeg assistant remains available.
- Browser dictation is user initiated, stops on cancellation, timeout or loss of visibility, and requires review before sending. Read-aloud is optional. Browser speech services can use the network. No microphone recording, transcript or GPS trail is saved by Assist. The last 12 messages remain in tab memory until reset, city change, account change or reload. The UI and spoken summaries are German.
- An active, visible challenge can show local departure, later-service and end-window reminders. Dismiss per ride or disable under preferences. The separate live toggle controls provider requests. No background notifications. Rerouting uses the existing preview, preserved progress and original deadline.
- Guests save preferences in IndexedDB. Account preferences use profile-scoped D1 with revision checks, export and deletion. The additive migration for an existing database is `migration-51.sql`. Deleting an account removes its preference record. No implicit profile learning.
- Winnipeg remains the primary network. Berlin uses a five-line VBB timetable pilot inside Assist, with station-to-station journeys and published timed transfers. It does not support live, GPS, accessible routing, a map or challenge optimization. See `public/THIRD_PARTY_NOTICES.md`. Regenerate the compressed extract using `python3 berlin.py vbb.zip` with the 2026-12-23 archive. A different feed requires a calendar and attribution review. Refresh the asset manifest with `python3 manifest.py` after public changes.
- The gateway exposes cities and calendar health, profile preferences and short-lived anonymous sessions. The optional `agent-entry.mjs` binds an AIChatAgent through a validated HTTP request. Status and complete proposals stream as NDJSON. No SDK WebSocket or remote action executor is public. Without that binding `worker.mjs` uses the same stream directly. All action previews and confirmation happen locally. No server-side conversation history.
- One-shot consent applies to the current prompt. Local commands take priority. Unrecognized requests can fall back to Workers AI. Existing limits of four requests per minute per rate key and 120 daily model calls per instance apply. `AI_MONTHLY_CALLS` is a request ceiling, not a monetary guarantee. Zero disables inference. Real provider quality, costs, device speech and iPad Safari still need separate validation.

## Historical 5.0.3 operations notes

The settings below describe the previous Winnipeg release. They are not a deployment recipe for 5.1.

# Linienjagd 5 · Public beta for Winnipeg

Release snapshot from 31 December 2026. The Worker is named `linienjagd`. The site is accessible over HTTPS without an account. Responses ask search engines to avoid indexing this beta. The separate older sites are unaffected.

## Check a local copy

Use Node 24 in this folder. No npm packages or API keys are required for the tests.

- `node test.mjs` exercises the request handlers with an in-memory SQLite database, stubbed inference and rate limits. It checks consent, allowed actions, login, ownership, concurrent edits, deletion and invalid requests.
- `node planner-test.mjs` runs the real planner against the included winter feed and pedestrian network. It checks a short optimization, a journey and the archived 72-route example. It does not establish current real-world service.
- `python3 -m http.server 8080 --directory public` starts a local static preview. Use localhost. The hosted Worker is necessary for the cloud and live features.

## Deployment inventory

The exact public files are in public/. The Worker entry point is worker.mjs. Other Worker modules are ai.mjs, routing.mjs, intent.mjs and storage.mjs. The last two are identical to the public modules of those names. Keep each pair in sync. asset-manifest.json records the uploaded file sizes and first 32 hex characters of SHA-256 of the file suffix including the dot, a zero byte, and the file bytes.

Cloudflare Worker settings for this build are recorded in worker-settings.example.json. The file is metadata for the Cloudflare upload API. Replace both placeholders with values for the target environment. Apply schema.sql only to the intended new D1 database. Use the Workers Static Assets upload session for the public directory and bind the resulting asset package with run_worker_first. Upload all five JavaScript modules together. Do not serve the project root as static files. Keep the Winnipeg Transit key only on the separate LIVE service. No production secrets, visitor data or access codes are in this package.

Assistant interpretation is opt-in per request. At most 120 model calls are reserved per UTC day by the database on this instance, with rate limits per client at the edge. The allowance belongs to the whole instance. Other workloads may compete for Cloudflare account resources. A failed inference can still use an allowance. No payment plan change was made. The model cannot call APIs or write to the database. A confirmed proposal invokes client code. Some actions use browser capabilities, including geolocation and optional German dictation. Device and browser support vary.

## Maintenance

- The included Winnipeg timetable covers 13 December 2026 through 10 April 2027. Before changing feeds, replace related graph, atlas, example and schedule data, update the data version and digest, review time zone and date limits, and change the offline cache version. Validate the new feed before publication.
- Older sites use separate browser storage and databases. Export a selected tour as JSON on its original site. Import it via Archiv on the new origin. A new account has a new login code. Imports on a signed-in account synchronize to the cloud.
- Use the Cloudflare deployment history for rollback. This leaves D1 data untouched. The live service and test environments are separate and should remain available for existing users.
- General feedback goes to https://github.com/Sn1fferjoe/Linienjagd./issues. Do not submit personal or confidential reports there. Before a general launch confirm the responsible operator, a confidential contact channel, applicable jurisdictions, youth consent, service agreements, retention and incident response. No legal certification or independent security audit is included.
- The beta has been exercised in Chrome. Test dictation and location separately on supported phones and iPads. Check real-world conditions before relying on suggested trips. This project is independent from the City and Winnipeg Transit.

See public/info.html, public/LICENCE.txt and public/THIRD_PARTY_NOTICES.md for privacy details and attribution.

## Beta 5.0.3 · 31 December 2026

This directory is the self-contained build for Winnipeg. The repository root and v5/ are earlier generations. This release was reconstructed from the saved package after comparing every one of its 51 public assets and five server modules against the deployed Worker. The branch starts at release/linienjagd-5. The verified production rollback version before this release is 29b94095-5078-4b8a-8ab7-583527a9f5ed. No data migration is required.

### Changes and operations

- Generate the asset manifest with `python3 manifest.py` after changes. Increment the worker cache identifier in public/sw.js and the registration query in public/app.mjs. Verify that the two shared modules match their copies in public/.
- Use separate D1 and rate namespaces on the release candidate. Both environments call the existing live-departure service. Never expose its key to the frontend. Test D1 with a disposable account only.
- The optional Cloudflare Pages entry point is pages/_worker.js. Deploy in advanced mode with an empty static manifest. Bind APP to linienjagd-5-rc on preview and linienjagd on production. Requests retain the browser origin. Keep the Worker address available for existing local data and login sessions. Each hostname has separate browser storage. Sign in with the existing private code to access cloud tours on the same production backend. Guest tours transfer by export and import.
- The search comparison reports fresh method results separately from a dated reference. An archived route is eligible only after replay against actual service IDs, stops, slack, full walking policy, times and constraints. The 31 December test validated 72 lines with estimated transfers. This is neither an optimality claim nor street-level verification.
- Live matches use date, route and time. Ties require a unique matching headsign. Cancellations and tight connections offer a confirmed replan. Sample loading overlaps timetable import. Map playback now walks the segment list incrementally.
- Assist accepts additional local German and English requests, with optional inference and explicit confirmation. Account-specific requests carry the active profile to protect against another tab changing accounts. No private contact address was added.
- Run both Node suites from this folder. Check address normalization with a civic address, location consent and denial, saving without GPS, offline fallback, touch navigation and missed trips. Do not store account codes or session cookies in the repo. The live service and cloud inference depend on provider availability. Simulator results do not establish physical iPad behavior.
