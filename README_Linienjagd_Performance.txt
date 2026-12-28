LINIENJAGD: TABLET- UND PERFORMANCE-FIXES

WICHTIG
Die GitHub-Verbindung in dieser Sitzung konnte Dateien nur lesen, nicht schreiben.
Deshalb liegt hier ein Installationsskript bereit. Es ändert dein lokales Repository,
nicht automatisch GitHub oder die veröffentlichte Website.

ANWENDEN
1. Lade dein Repository von GitHub herunter und entpacke es.
2. Lege apply_lj_tablet_fixes.py direkt in denselben Ordner wie index.html und package.json.
3. Öffne dort ein Terminal und führe aus:

   python apply_lj_tablet_fixes.py

4. Danach ausführen:

   npm test

5. Änderungen prüfen und anschließend committen/pushen. Erst dann kann GitHub Pages
   die neue Version veröffentlichen.

Das Skript legt vor dem Ändern eine Sicherung unter .linienjagd-backup/ an.
Bei einem Fehler während der eingebauten Syntaxprüfung werden die Originaldateien
automatisch zurückkopiert.

ENTHALTENE ÄNDERUNGEN
- Repariert den fehlerhaften Inline-Script-Eintrag in index.html.
- Lädt city-search.js in der richtigen Reihenfolge vor app.js.
- Begrenzt Stop-Haltestellen-Vorschläge auf maximal 80 DOM-Optionen, dynamisch gefiltert.
- Rendert zunächst maximal 140 Linien-Chips, weitere können gezielt eingeblendet werden.
- Baut die Route-Validierungs-Suche mit einem einmaligen Index statt einem vollständigen
  connections.filter(...).sort(...) für jede einzelne Fahrt.
- Entfernt einen redundanten Filter innerhalb des Routenscans.
- Schaltet teure Blur-Effekte auf Touch-/Tablet-Geräten ab und passt das Layout für
  mittlere Bildschirmbreiten an.
- Korrigiert die npm-Testpfade auf die Dateien, die laut aktuellem Repository tatsächlich
  vorhanden sind.

Die Optimierungen sind Code-Änderungen, keine gemessenen FPS- oder Laufzeitversprechen.
Die echte Geschwindigkeit muss danach mit einem großen GTFS-Datensatz auf dem Tablet
getestet werden.
