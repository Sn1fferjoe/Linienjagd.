LINIENJAGD – CITY SEARCH FIX

This update replaces only the existing root file:
  linienjagd-realtime.js

INSTALLATION
1. Open the GitHub repository: Sn1fferjoe/Linienjagd.
2. Open the root-level file named linienjagd-realtime.js.
3. Choose Edit or Replace file.
4. Replace its entire contents with the linienjagd-realtime.js from this ZIP.
5. Commit the change to the main branch.
6. Reload the GitHub Pages website. If the old version is cached, do a hard refresh or open the site in a private tab once.

WHAT CHANGES
- The old fixed network dropdown and manual GTFS URL field are hidden.
- The new city field uses Photon / OpenStreetMap autocomplete.
- Selecting a place searches the project's feeds.json catalog.
- A matching public GTFS feed is selected and downloaded through the existing Cloudflare Worker route /feed/catalog/{id}.
- The existing GTFS importer, route engine, line filters, map, and timeline are retained.
- The Cloudflare Worker address remains available under Advanced Settings. It is normally only needed once and is read from the existing saved lj3-proxy-base setting.
- The ZIP upload remains available as a fallback under Advanced Settings.

IMPORTANT LIMITATION
A city can only be imported automatically when the public catalog contains a compatible downloadable GTFS dataset for that city or its region. The feature does not invent a timetable when an operator publishes only PDFs or no public data feed. Some regions may have multiple datasets; in that case the app presents the matches for selection.

The city geocoder uses the public Photon service. The GTFS lookup uses the repository's existing feeds.json catalog and Cloudflare Worker endpoint.
