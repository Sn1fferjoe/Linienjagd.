# Linienjagd – Redesign-Patch

Dieses Paket enthält nur die Dateien, die für das neue Frontend und den verzögert geladenen 3D-Bus geändert oder neu angelegt werden müssen.

**Ausgangsbasis:** Der Projektordner enthält mehrere ZIP-Versionen. Der Binärzugriff auf das ausdrücklich genannte Original-ZIP war in dieser Sitzung nicht möglich. Deshalb wurde der Patch gegen die lesbaren Dateien des aktuellen GitHub-`main`-Stands `Sn1fferjoe/Linienjagd.` erstellt. Er wurde nicht aus dem Projekt-ZIP entpackt. Prüfe vor dem Einspielen, dass dein lokaler Repository-Stand dazu passt.

## Dateien im Paket

**Im Repository ersetzen**

- `index.html`
- `app.css`
- `city-search.js`

**Neu ins Repository-Stammverzeichnis legen**

- `bus-loader.js`
- `bus-scene.js`

Die Dateien müssen direkt neben `app.js`, `linienjagd-worker.js` und `three.module.min.js` liegen. Nicht in einem Unterordner ablegen.

## Diese Dateien ausdrücklich behalten

- `app.js` – vorhandene Routenlogik und Element-ID-Verknüpfungen bleiben unverändert.
- `linienjagd-worker.js` – GTFS-Import, Connection Scan, Routenvalidierung, Zwischenresultate und Zeiten nach Mitternacht bleiben unverändert.
- `cloudflare-worker.js` und `config.js` – vorhandenen Cloudflare-Proxy weiterverwenden.
- `three.module.min.js` – lokale Three.js-Bibliothek; sie wird nicht von einem CDN geladen.
- `leaflet.js`, `leaflet.css`, `linienjagd-realtime.js`, `jszip.min.js`, `logo.svg` und `feeds.json` – bestehende lokale Abhängigkeiten und Daten behalten.

Es ist kein Render-Dienst, kein API-Schlüssel und kein kostenpflichtiger Anbieter neu erforderlich.

## Manuelles Einspielen in GitHub

1. ZIP entpacken.
2. Die drei Ersetzungsdateien im Repository-Stammverzeichnis überschreiben.
3. `bus-loader.js` und `bus-scene.js` zusätzlich in das Stammverzeichnis hochladen.
4. Keine anderen Dateien löschen oder überschreiben.
5. Alle fünf Dateien auf `main` committen.
6. Nach dem GitHub-Pages-Deployment die Seite neu laden. Bei alten Dateien ggf. einen harten Reload durchführen.

Der GitHub-Connector dieser Sitzung hat Lesezugriff erlaubt, Schreibversuche aber mit HTTP 403 abgewiesen. Deshalb enthält das Paket die fertigen Dateien; es wurde kein Commit im Repository erstellt.

## Aktualisierte Designrichtlinien

- Die Oberfläche verwendet ein festes 12-Spalten-Raster auf Desktop und Tablet; auf schmalen Displays wird es in eine lineare mobile Spalte überführt.
- Typografie ist auf genau drei Stufen begrenzt: Metadaten (12 px), Fließtext (16 px) und Display-Titel (responsiv skaliert). Alle CSS-Schriftgrößen referenzieren ausschließlich diese drei Tokens.
- Die Grundfarben bleiben Schwarz, Weiß und Gelb `#ffd400`. Neon ist auf warme gelbe Lichtkanten und dezente Reflexe begrenzt.
- Planner, Ergebnisfelder, Vorschläge und erweiterte Einstellungen nutzen transparente Glasflächen mit `backdrop-filter`, feinen weißen Kanten und inneren Lichtreflexen. Es werden keine externen Fonts geladen.
- Der 3D-Bus erhält zusätzliche schmale gelbe LED-Lichtleisten. Die 3D-Szene bleibt weiterhin verzögert geladen und wird bei reduzierter Bewegung, Datensparmodus oder erkannter schwacher Hardware ausgelassen.

## Technische Hinweise

- `feeds.json` wird von `city-search.js` erst nach einer mindestens zwei Zeichen langen Stadtsuche angefordert. Der anschließende Aufruf aus dem unveränderten `app.js` wird aus dem bereits geladenen Speicherinhalt beantwortet.
- Katalog-Downloads gehen über `window.LJ_PROXY/feed/catalog/:id`. Das bestehende Cloudflare-Deployment muss diese Katalog-Route enthalten. Die `connect-src`-Regel in der Content-Security-Policy ist auf den derzeit in `config.js` hinterlegten Worker-Host begrenzt.
- Winnipeg und Berlin sind direkte Schnelltreffer. Für andere Städte wird der bestehende öffentliche GTFS-Katalog geladen.
- Die Standardauswahl ist Bus. Weitere Verkehrsmittel und das optionale Ziel sind eingeklappt.
- Der Fahrplan wird weiterhin im bestehenden Web Worker importiert. Importfortschritt und erste Zwischenroute werden von der vorhandenen App weitergereicht.
- Die 3D-Szene wird erst nach dem ersten Render und bei sichtbarem Busbereich geladen. Bei reduzierter Bewegung, Datensparmodus oder erkannten schwachen Geräten bleibt die statische Busgrafik aktiv.
- Das Studio-Reflexionslicht wird prozedural als lokale Float-Environment-Texture erzeugt. Es wird keine externe HDRI-Datei und kein zusätzlicher Dienst geladen.
- Die Karte verwendet die bereits vorhandene lokale Leaflet-Bibliothek und die öffentlichen OpenStreetMap-Kacheln.

## Nach dem Deployment prüfen

1. Beim bloßen Öffnen darf `feeds.json` nicht angefordert werden.
2. Erst beim Eingeben einer Stadt darf genau ein Katalogabruf erscheinen.
3. Den GTFS-Download unter `feed/catalog/:id` im Netzwerkprotokoll kontrollieren.
4. Nach dem Import eine Starthaltestelle aus den Vorschlägen auswählen und „Route berechnen“ drücken.
5. Karte, Fahrplan, Browserkonsole und die drei Kennzahlen Download / Import / Suche kontrollieren.
