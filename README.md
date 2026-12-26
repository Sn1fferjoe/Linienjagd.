# Linienjagd 2.0

Linienjagd ist eine lokale Webanwendung zur heuristischen Planung einer Tagestour, die möglichst viele unterschiedliche Linien eines GTFS-Verkehrsnetzes abdeckt.

## Dateien

- `linienjagd.html` – responsive Benutzeroberfläche.
- `linienjagd-worker.js` – GTFS-Import, Verbindungsscan, Suchzustände und Ergebnisvalidierung im Web Worker.
- `linienjagd-realtime.js` – schlanker GTFS-Realtime-Protobuf-Decoder.
- `linienjagd-vendor/jszip.min.js` – lokal eingebundene JSZip-Abhängigkeit für das Entpacken von GTFS-ZIP-Dateien.
- `linienjagd-vendor/JSZIP-LICENSE.markdown` – Lizenzhinweis zur JSZip-Abhängigkeit.
- `server.mjs` – optionaler lokaler Webserver mit eng begrenztem Proxy für die eingebauten Feeds.
- `linienjagd-tests/mini-transit-fixture.zip` – künstlicher Testfahrplan; ausdrücklich kein echter Verkehrsdatensatz.
- `linienjagd-tests/generate_fixture.py` – erzeugt den Testfahrplan reproduzierbar.
- `linienjagd-tests/smoke-test.mjs` und `realtime-test.mjs` – reproduzierbare Worker- und GTFS-RT-Decoder-Tests.

## Start

Voraussetzung: Node.js 20 oder neuer.

1. Alle Dateien und den Ordner `linienjagd-vendor` im selben Verzeichnis belassen.
2. In diesem Verzeichnis `node server.mjs` ausführen.
3. Im Browser `http://127.0.0.1:8787` öffnen.
4. Winnipeg Transit oder VBB auswählen. Die App prüft beim ersten Start automatisch die gewählte Standardquelle und lädt bei einem gespeicherten Datensatz spätestens nach 12 Stunden erneut. Die automatische Aktualisierung lässt sich in der Oberfläche abschalten. **Aktuelle Daten laden** erzwingt einen Download. Alternativ eine GTFS-ZIP-Datei manuell hochladen; der manuelle Datensatz wird lokal wiederhergestellt und nicht automatisch durch eine andere Quelle ersetzt.

Die Worker-Datei wird relativ zur HTML-Datei geladen. Deshalb die Anwendung nicht direkt über `file://` öffnen. Der lokale Server speichert Fahrpläne in IndexedDB des Browsers; der Fahrplan bleibt auf dem Gerät.

Zum Beenden des Servers `Ctrl+C` drücken. Der Server bindet nur an `127.0.0.1` und stellt keinen frei verwendbaren URL-Proxy bereit. Er kennt nur die fest eingetragenen Feed-Endpunkte.

## Datenquellen

### Winnipeg Transit

- Statischer GTFS-Feed: `https://gtfs.winnipegtransit.com/google_transit.zip`
- Offizielle API-Dokumentation: `https://api.winnipegtransit.com/home/api/v4`
- Winnipeg stellt Echtzeitinformationen über eine eigene API bereit. Das ist nicht derselbe standardisierte GTFS-Realtime-Protobuf-Feed, den diese Version direkt verarbeitet. Die App behauptet deshalb nicht, Winnipeg-Liveinformationen automatisch einzulesen.

### VBB Berlin-Brandenburg

- Offizielle Datensatzseite: `https://unternehmen.vbb.de/digitale-services/datensaetze`
- Offizieller GTFS-Download-Link auf der Datensatzseite: `https://unternehmen.vbb.de/gtfs`
- GTFS-Realtime: `https://production.gtfsrt.vbb.de/data`
- Der VBB aktualisiert den statischen GTFS-Datensatz laut Datensatzseite zweimal wöchentlich. Der Betreiber meldet eine eingeschränkte RT-Datenabdeckung seit 04.06.2026. Laut Feed-Statusseite gilt ein Limit von 7 Anfragen pro Minute, bei unkomprimierten Abfragen 2 pro Minute; Linienjagd fragt maximal einmal pro Minute ab und zeigt den Abdeckungs-Hinweis an. Der Feed kann technisch erreichbar sein, ohne alle Fahrten oder Störungen abzudecken.

Die eingebauten Downloads verwenden die offiziellen Quellen. Liefert eine URL HTML statt einer ZIP-Datei, wird die Antwort verworfen; anschließend kann der ZIP-Download der Verkehrsquelle manuell hochgeladen werden. Beim direkten Öffnen der HTML-Datei von einem anderen Webhost können CORS-Regeln den Download verhindern. Der Node-Server proxy't ausschließlich die drei oben festgelegten URLs.

Für andere Verkehrsunternehmen kann eine direkte GTFS-ZIP-URL eingetragen werden. Eine automatische globale Suche im Internet nach beliebigen Verkehrsunternehmen ist bewusst nicht implementiert: Dafür gibt es keinen einheitlichen, zuverlässigen und frei abfragbaren Verzeichnisdienst.

## Funktionsumfang und GTFS-Behandlung

- `agency.txt`, `stops.txt`, `routes.txt`, `trips.txt`, `stop_times.txt`, `calendar.txt`, `calendar_dates.txt`, `frequencies.txt`, `transfers.txt`, `pathways.txt`, `shapes.txt` und `feed_info.txt` werden eingelesen, soweit sie vorhanden bzw. für den gewählten Betriebstag erforderlich sind.
- CSV wird im Worker inkrementell geparst; Anführungszeichen, Kommas und mehrzeilige Felder werden berücksichtigt.
- Servicekalender und Ausnahmetage bestimmen den Betriebstag. GTFS-Zeiten über Mitternacht (z. B. `25:10:00`) bleiben erhalten.
- Linienidentität verwendet Betreiber-ID plus `route_id`, nicht nur den sichtbaren Liniennamen.
- Frequenzfahrten mit `exact_times=1` werden als exakte Abfahrten expandiert. Bei `exact_times=0` werden Headway-basierte Abfahrten als Näherungen erzeugt und in der Route gekennzeichnet.
- `pickup_type` und `drop_off_type` ungleich 0 werden nicht als regulär nutzbare Einstiegs-/Ausstiegsstelle behandelt. Telefon- bzw. fahrerabhängige Buchungsfälle werden daher nicht als frei benutzbare Linienfahrt angenommen. Standard- und erweiterte `route_type`-Codes werden getrennt klassifiziert; Busfilter schließen auch Oberleitungsbusse ein, aber nicht automatisch Bedarfsbusse/Fernbusse.
- `transfers.txt`-Sperren und Mindestumsteigezeiten sowie Gehwege aus `pathways.txt` werden berücksichtigt. Fahrt-/linienbezogene Transferregeln werden selektiv auf passende Verbindungen angewandt, nicht pauschal auf alle Linien an den betreffenden Haltestellen. Räumlich nahe Haltestellen werden per Koordinatenraster gesucht, nicht durch einen vollständigen Haltestellen-gegen-Haltestellen-Vergleich.

## Suchverfahren

Die Suche verwendet eine zeitabhängige Connection-Scan-Verarbeitung. Für jede Verbindung werden erreichbare Zustände an der Einstiegshaltestelle geprüft. Zustände tragen eine Bitmaske der bereits abgedeckten Linien, Ankunftszeit, Umstiege, Wartezeit und Fußweg. Dominierte Zustände werden entfernt; pro Haltestelle und Fahrt bleibt eine begrenzte Zahl aussichtsreicher Zustände erhalten.

Das ist eine heuristische Mehrzielsuche mit begrenzter Zustandsbreite und wechselnden kleinen Gewichtungen zur Tie-Break-Variation. Sie versucht zuerst die Zahl unterschiedlicher Linien zu maximieren und danach Umstiege, Wartezeit, Fußwege und Endzeit zu reduzieren. **Sie ist kein exakter Optimierer und liefert keinen Optimalitätsbeweis.** Ein nicht vollständiges Ergebnis beweist nicht, dass keine vollständige Route existiert.

Die Suche unterstützt einen optionalen Zielhalt und läuft gemeinsam mit dem Import in einem Web Worker; der Abbruch wird an den Worker gesendet. IndexedDB speichert die heruntergeladenen ZIP-Dateien lokal. Der Worker liest den gespeicherten ZIP-Container neu ein, wenn das Datum geändert wird. Solange kein Datum manuell festgelegt wurde, übernimmt die Oberfläche die Zeitzone des importierten Feeds für die heutige Datumswahl.

## Echtzeit

Der GTFS-Realtime-Protobuf-Decoder verarbeitet Trip Updates, Stornierungen, Stop-Time-Updates, Vehicle Positions einschließlich Position/Koordinaten und Service Alerts einschließlich Text und betroffener Linien-/Haltestellen-Selektoren. Trip Updates verschieben planmäßige Abfahrts- und Ankunftszeiten und können Fahrten stornieren. Aktive Service Alerts vom Typ `NO_SERVICE` sperren passende Linien bzw. Einstiegs-/Ausstiegshalte; andere Alert-Effekte werden angezeigt, aber nicht als Fahrplanänderung modelliert. Fahrzeugpositionen und Hinweise werden angezeigt, aber nicht als zusätzliche Fahrtverbindungen in die Suche umgewandelt. Der Feed wird nur für den aktuellen Betriebstag in der Zeitzone des Verkehrsnetzes angewendet. Trip Updates und Fahrzeugpositionen älter als 90 Sekunden werden nicht angewendet; Service Alerts älter als 10 Minuten werden nicht als aktuell angezeigt.

Eine erfolgreiche Feed-Abfrage ist keine Garantie für vollständige Datenabdeckung. Der VBB hat eine solche Einschränkung explizit veröffentlicht. Für Winnipeg ist in dieser Version kein standardisierter GTFS-RT-Endpunkt eingebaut.

## Bekannte Grenzen

- Es gibt noch keinen universellen, automatisch durchsuchten Feed-Katalog. Eingebaut sind Winnipeg und VBB; andere Städte benötigen eine GTFS-URL oder einen manuellen ZIP-Upload.
- VBB-Download-Routen und fremde Feeds können sich ändern. Der Import validiert die Antwort, kann aber einen geänderten Quellpfad nicht erraten.
- Detaillierte, fahrt- und liniengebundene GTFS-Transferregeln sowie In-seat-Transfer-Semantik (Transfer-Typen 4/5) werden nicht vollständig modelliert; falls solche Felder gefunden werden, erscheint ein Hinweis.
- `shapes.txt` wird gezählt, aber noch nicht für eine echte Fußweg- oder Karten-Geometrie genutzt. Fußwege zwischen nahen Haltestellen beruhen auf Luftlinien; Flüsse, Gleise, Gebäude, Straßennetze und Barrieren sind damit nicht zuverlässig erfasst.
- Der aktuelle Suchkern ist auf statische Stop-to-Stop-Verbindungen ausgelegt. GTFS-Flex-/On-Demand-Zonen, kontinuierliche Einstiegs-/Ausstiegsmöglichkeiten, komplexe Barrierefreiheit, Fahrgastkapazitäten und Echtzeit-Fahrzeugpositionen als dynamische Zusatzkanten werden nicht vollständig optimiert.
- Bei Feeds mit mehreren Agentur-Zeitzonen wird für Echtzeit-Zeitstempel derzeit die erste erkannte Agentur-Zeitzone verwendet. Statische GTFS-Servicezeiten bleiben als lokale Betriebstagszeiten erhalten.
- Die unabhängige Validierung prüft die rekonstruierte Verbindungskette, Zeitordnung, Umstiegspuffer und bekannte Haltestellen. Sie ersetzt keine Live-Betriebsbestätigung und keine Prüfung gegen Straßennetz- oder Baustellendaten.

## Testen

Erzeuge den künstlichen Testdatensatz erneut:

```bash
python linienjagd-tests/generate_fixture.py
```

Lade anschließend `linienjagd-tests/mini-transit-fixture.zip` manuell in der App. Führe zusätzlich die automatisierten Tests aus dem Projektordner mit `node linienjagd-tests/smoke-test.mjs` und `node linienjagd-tests/realtime-test.mjs` aus. Wähle den 25.12.2026, Start `Start Plaza`, Zeit `06:00` bis `25:00` und suche. Der Fixture enthält drei Buslinien, eine Frequenzfahrt mit `exact_times=0`, eine Transferregel, eine Pathway-Verbindung, eine quoted CSV-Haltestelle, Shape-Punkte und eine Fahrt nach Mitternacht.

Es wurden hier keine vollständigen Live-Benchmarks für Winnipeg oder Berlin durchgeführt. Dafür müsste der jeweilige aktuelle echte Datensatz erfolgreich bezogen und im Browser mit dokumentierter Hardware getestet werden. Importzeit, Fahrten, Verbindungen, Suchdauer und Durchläufe werden in der App protokolliert; daraus darf ohne identische Messbedingungen kein Vorher/Nachher-Performanceversprechen abgeleitet werden.
