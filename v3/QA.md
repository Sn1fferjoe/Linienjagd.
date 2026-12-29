# December 2026 release checks

## Measured results

These are individual runs in a Linux test environment. They are not predictions for a particular phone or tablet. The Winnipeg comparison uses the same official archive, 06:00 to midnight on 29 December 2026, stop 20245, no walking, a 180-second transfer margin and a four-second search budget. Import measurements are internal processing intervals. The old engine loaded shapes up front and the new one defers drawing until after optimization. Peak resident memory is for the Node process. It excludes browser rendering and tile cache. Search outcomes vary with the budget and execution speed.

| Engine and dataset | Import | Search | Peak RSS | Route IDs reached |
| --- | ---: | ---: | ---: | ---: |
| Previous Winnipeg, first run | 1,028 ms | 4,008 ms | 968 MiB | 61 / 72 |
| Previous Winnipeg, repeated | 1,143 ms | 4,001 ms | 942 MiB | 60 / 72 |
| 3.0 Winnipeg, no walk | 479 ms | 4,021 ms | 277 MiB | 62 / 72 |
| 3.0 Winnipeg, estimated walks up to 400 m | 554 ms | 8,078 ms | 274 MiB | 69 / 72 |
| 3.0 Vancouver, Waterfront Station Bay 3 | 2,886 ms | 4,094 ms | 446 MiB | 72 / 230 |
| 3.0 Berlin-Brandenburg, Alexanderplatz | 5,267 ms | 4,108 ms | 682 MiB | 38 / 1,028 |

The two larger cases used the same date, hours and buffer with no walks. Vancouver had 740,705 stop events and Berlin-Brandenburg 1,396,655. One unusable trip was skipped on the latter. The estimated Winnipeg result required 5,895 m of walking. This is a search experiment, with no route-by-route street verification. The earlier implementation of the new scan reached 60 lines in four seconds. Adding sparse and early-service seeds before adaptive search raised this to 62 in the release run.

## Public Worker

- A default challenge run in headless Chromium with touch enabled, reduced motion and an 820 × 1180 viewport produced 63 of 72 lines in 74 rides with shape matches for all 74. Time from the button press to results was 9.442 s including 587 ms import and 8.02 s of search. The 17 h 55 min 57 s itinerary ends at 23:55:57 with no walks. An independent Python replay matched trip IDs, service calendars, sequence numbers, stops, times, 180-second changes, final duration and the coverage set to the downloaded ZIP. A second replay passed for a 73-ride quick search requiring BLUE.
- In the touch run, the frame interval at the 95th percentile was 16.8 ms. One interval out of 579 exceeded 50 ms. A subsequent Oranienburg autocomplete API request took 30 ms on the open connection, excluding the input debounce. A separate curl batch including initial connection overhead took 2.84 s for Winnipeg search.
- First contentful paint was 124 ms locally. Public Chromium runs through the test proxy measured 6.42–8.06 s. In the instrumented desktop run the initial response began at 6.30 s and paint followed about 114 ms later. The 24 visible third-party tiles finished later. Transit lines render independently. Initial network delay remains a concern. No field data or physical iPad benchmark is available.
- Checked the site and planner redirect, retained live page, classic page and scripts, health, city search, Winnipeg departures and nearby and named stop searches. An unknown feed ID returned HTTP 404. The public service returned usable ZIPs for Winnipeg Transit, TransLink and VBB. Directory counts are not successful download counts.
- Browser workflows covered keyboard suggestions, selecting Unicity Hub, date, requiring BLUE, alternative selection, synchronized map and timeline, fit control, JSON export, cancellation and manual ZIP import. Widths tested were 320, 390, 820, 1,024 and 1,366 CSS pixels. No body overflow was observed. Automated axe checks produced zero violations on the tested planner and selected result for the chosen WCAG A and AA tags. This is partial evidence. VoiceOver, physical Safari and a full accessibility audit remain outstanding.
- Eight Node test groups passed, covering schedule exceptions, overnight services, pickup rules, mandatory and excluded lines, transfer restrictions, walking, invalid stop references, time order, frequencies and the discovery API. The legacy real-time decoder and smoke tests passed. Twelve Python backend tests passed with two dependency deprecation warnings. The original Python backend is retained separately from the deployed Worker.

## Interface decisions

The interface starts with a city field, departure stop, date and available time. A full map and a single form share the desktop viewport. On a phone, the form comes first and the map stays available above the results. The heading, interface heading and body form three text tiers. The black surface protects contrast, white carries details, and #FFD400 highlights the primary action, selected leg and progress. The glass effect is restricted to compatible fine-pointer devices. Motion uses a short press response, no repeating decoration, and reduced-motion behavior. Route highlights and selected stop names carry the information, so playback or video download is unnecessary.

Public product and technical references informed these decisions. They describe workflows, not private implementation details or measured performance of other products.

| Reference | Adapted decision | Check |
| --- | --- | --- |
| [Apple Maps on iPad](https://support.apple.com/en-ca/guide/ipad/ipadfc041f0a/ipados) | Show the map beside a compact trip editor. Keep secondary route settings behind a control. | Constrain the panel width and refit the map for both tablet orientations. |
| [Linear search](https://linear.app/docs/search) | Put the recent city and a few relevant suggestions near the active field. Support keyboard selection without a command palette. | Check arrow keys, Enter and cancellation of stale responses. |
| [Transit trip planning](https://help.transitapp.com/article/94-plan-a-trip-from-a-to-b) | Compare candidate journeys directly above a chronological list. Keep board and alight details together. | Exercise a 74-ride itinerary, a leg tap and the full-route reset. |
| [Google Maps transit on iOS](https://support.google.com/maps/answer/6142130?co=GENIE.Platform%3DiOS&hl=en) | Make modes optional and keep scheduled trips separate from live departures. | Check the mode and line filters and the live stop endpoint independently. |
| [Vercel typography](https://vercel.com/font) | Use legible numerals and restrained type hierarchy for dense operational data. Use locally hosted Manrope with tabular time values. | Check long stop names and narrow screens. |
| [ARIA combobox](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/) and [Leaflet](https://leafletjs.com/reference-1.9.4.html) | Keep list navigation accessible and geometry on canvas. Use a synchronized button list as the alternative to selecting a polyline. | Inspect active selection, time labels, contrast, zoom and leg focus. |

The release does not include generated video. The existing mapping and routing tools work independently of creative services.
