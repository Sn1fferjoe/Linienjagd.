# Linienjagd 3.0 – Upload-Paket

## Dateien dieses Pakets

- `index.html` – neue Anwendungsoberfläche.
- `app.css` – modernes dunkles 3D-/Glass-Design und mobile Darstellung.
- `app.js` – GTFS-Laden, IndexedDB-Cache, Worker-Anbindung, Routensuche, Karte, Fahrplan-Timeline und Export.
- `logo.svg` – neues Logo.
- `cloudflare-worker.js` – fest begrenzter CORS-Proxy für die eingebauten öffentlichen Feeds.
- `wrangler.toml` und `DEPLOY-CLOUDFLARE.md` – Worker-Konfiguration und Einrichtung.
- `server.mjs` – optionaler lokaler Testserver mit denselben festen Proxy-Endpunkten.

## Wichtig beim Hochladen

Lade die Dateien in den **Root-Ordner** deines bestehenden Repositorys hoch und überschreibe `index.html`. Behalte die folgenden vorhandenen Dateien im Root-Ordner, denn sie enthalten den vorhandenen GTFS-Suchkern und seine Abhängigkeiten:

- `linienjagd-worker.js`
- `linienjagd-realtime.js`
- `jszip.min.js`

Das Paket ersetzt absichtlich nicht den bisherigen Optimierungs-Worker. Die bisherige Connection-Scan-Suche, Validierung, Kalenderbehandlung und GTFS-Verarbeitung bleiben damit erhalten.

## Funktionshinweis zur Karte

Die Karte verbindet die GTFS-Koordinaten der Ein- und Ausstiegshaltestellen jeder Fahrt. Da der bestehende Such-Worker aktuell keine vollständigen `shapes.txt`-Geometrien an die Oberfläche zurückgibt, ist die Linie zwischen zwei Haltestellen schematisch und nicht straßengenau. Die Fahrplan-Timeline enthält die tatsächlichen Fahrtzeiten und Umstiege aus dem Suchergebnis.

## Reihenfolge

1. Paket entpacken.
2. Dateien in den Root-Ordner deines Repositories hochladen.
3. Cloudflare-Worker nach `DEPLOY-CLOUDFLARE.md` einmalig bereitstellen.
4. Worker-URL in der Website speichern und testen.
5. GTFS laden und die Tour berechnen.

## Lokaler Test auf einem Computer

Mit Node.js 20 oder neuer kannst du das Paket im selben Ordner lokal starten:

```bash
node server.mjs
```

Danach `http://127.0.0.1:8787` öffnen. Der lokale Server stellt dieselben fest begrenzten Winnipeg-/VBB-Endpunkte unter `/api/` bereit. Er bindet absichtlich nur an `127.0.0.1`; er ist kein Server für den öffentlichen Betrieb und ein iPad kann `127.0.0.1` nicht als deinen Computer erreichen. Für GitHub Pages wird der separate Cloudflare-Worker benötigt.

## Prüfstatus dieses Pakets

Geprüft wurden die JavaScript-Syntax, das Parsen der HTML-Datei, alle im Frontend referenzierten HTML-IDs, der lokale HTTP-Server sowie der Cloudflare-Worker mit simulierten Antworten (Health-Check, feste Allowlist, ZIP-Weitergabe, CORS und OPTIONS). Ein echter Download der aktuellen GTFS-Datei und ein Live-Test in deinem Cloudflare-Konto konnten hier nicht ausgeführt werden.
