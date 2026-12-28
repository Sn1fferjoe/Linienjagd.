# Prüfstatus des Redesign-Pakets

Stand: 28.12.2026

**Ausgangsbasis-Hinweis:** Das Projekt-Original-ZIP konnte nicht binär entpackt werden. Der Patch wurde anhand der lesbaren Dateien des aktuellen GitHub-`main`-Stands erstellt.

## Erfolgreich ausgeführte Prüfungen

- JavaScript-Syntaxprüfung (`node --check`) für `city-search.js`, `bus-loader.js` und `bus-scene.js`: bestanden.
- HTML-ID-Prüfung: 74 eindeutige IDs, keine Duplikate.
- ID-Kompatibilität: Alle 61 IDs der aktuellen Repository-Startseite sind im neuen HTML weiterhin vorhanden.
- App.js-Kompatibilität: Alle vom vorhandenen `app.js` verwendeten IDs sind vorhanden.
- Lazy-Catalog-Harness mit synthetischem Katalogeintrag: 0 Katalogabrufe beim Start, 1 Abruf nach Stadtsuche, zweiter `feeds.json`-Zugriff aus dem Speicher beantwortet, ZIP-URL auf `/feed/catalog/123` des konfigurierten Workers umgeschrieben.

Der Katalog-Harness verwendet einen künstlichen Datensatz und einen simulierten Fetch. Er beweist nicht, dass der echte Cloudflare-Worker online erreichbar ist.

## Nicht verifiziert

- Original-ZIP visuell im Browser in 390 × 844 und 1440 × 900: nicht verifiziert. Der Binär-Export des Projekt-ZIPs war nicht verfügbar.
- Live-GitHub-Pages-Seite und Live-Cloudflare-Worker: aus dieser Sitzung nicht erreichbar.
- Browser-Screenshots: Playwright/Chromium blockierte lokale HTTP-Navigation mit `ERR_BLOCKED_BY_ADMINISTRATOR`; deshalb werden keine simulierten oder erfundenen Browserbilder ausgegeben.
- Echter Winnipeg-/Berlin-/Katalog-GTFS-Download und anschließender Import in einem Browser.
- Route auf dem vorhandenen künstlichen GTFS-Fixture nach Einbindung des neuen HTML: nicht erneut ausgeführt. Der Routing-Worker selbst wurde nicht verändert.
- Tatsächliche Map-Darstellung, Browserkonsole, WebGL-Reflexionsmaterial und Scroll-Zerlegung in Safari/iPad und Desktop.
- Reale Vorher-/Nachher-Messung der Lade-, Import- und Suchzeit auf demselben Gerät. Die Oberfläche zeigt diese Messwerte nach einem echten Lauf an.

## Bekannte frühere Benchmark-Notiz

Das Repository enthält einen Benchmarkbericht vom 25.12.2026 für einen sehr kleinen künstlichen Fahrplan (4 Haltestellen, 3 Buslinien). Dort wurden als Median 22 ms Import und 68 ms Suche notiert. Diese Werte stammen nicht aus diesem Redesign-Lauf und sind kein Vorher-/Nachher-Vergleich für echte Städte.


## Zusätzliche Prüfungen der Glass-/Neon-Überarbeitung

- CSS mit `tinycss2` geparst: keine Syntaxfehler.
- CSS-Schriftgrößen geprüft: ausschließlich `--type-meta`, `--type-body` und `--type-display` werden verwendet (drei Stufen).
- HTML geprüft: 74 eindeutige IDs, keine Duplikate.
- `node --check` für `city-search.js`, `bus-loader.js` und aktualisierte `bus-scene.js`: bestanden.
- Chromium-Layoutprüfung erneut versucht; lokale HTTP- und `file://`-Navigation werden in dieser Umgebung mit `ERR_BLOCKED_BY_ADMINISTRATOR` unterbunden. Daher sind auch für die neue Glass-/Neon-Fassung keine echten Browser-Screenshots oder visuellen Überlappungsmessungen verfügbar.
