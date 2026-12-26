# Linienjagd 2.0 – Test- und Benchmarkbericht

Stand: 25.12.2026

## Testumgebung

- Node.js: 22.16.0
- Python: 3.13.5
- Laufzeitumgebung: Linux x86_64
- Browser-End-to-End-Test: nicht erfolgreich ausführbar, weil die bereitgestellte Chromium-Umgebung lokale HTTP-Adressen blockiert (`ERR_BLOCKED_BY_ADMINISTRATOR`). Der HTTP-Server wurde separat mit `curl` geprüft.

## Reproduzierbarer künstlicher GTFS-Testdatensatz

`linienjagd-tests/mini-transit-fixture.zip` ist ein künstliches, absichtlich sehr kleines Netz. Es enthält 4 Haltestellen, 3 Buslinien, 3 Fahrten, eine Frequenzfahrt (`exact_times=0`), eine Transferregel, eine Pathway-Verbindung, Shape-Punkte, Kalenderausnahmen und eine Fahrt mit GTFS-Zeit nach Mitternacht (`24:26`). Es handelt sich ausdrücklich nicht um Winnipeg- oder Berlin-Daten.

Fünf Wiederholungen des Worker-Smoke-Tests ergaben:

| Messwert | Ergebnisse | Median |
|---|---:|---:|
| GTFS-Importzeit | 40, 21, 22, 25, 22 ms | 22 ms |
| Suchzeit | 73, 67, 75, 68, 66 ms | 68 ms |
| geprüfte Verbindungen pro Suche | 200, 200, 200, 200, 200 | 200 |
| Linienabdeckung | 3/3 in allen fünf Läufen | 3/3 |

In allen Durchläufen war die unabhängige Routenvalidierung erfolgreich. Zusätzlich bestanden Tests für Zielhaltestelle, kalenderbedingte Service-Ausnahme und `NO_SERVICE`-Alert. Der Echtzeit-Protobuf-Test prüfte Trip Update, negative Verspätung, Fahrzeugkennung/Koordinaten und Service-Alert-Text samt Linienselektor.

## Lokaler Server

- `/health`: HTTP 200
- `/`: HTTP 200, `text/html`
- `/linienjagd-worker.js`: HTTP 200, `text/javascript`
- unbekannter Pfad: HTTP 404

## Was diese Messung nicht belegt

- Kein Vorher/Nachher-Vergleich mit der ursprünglichen Linienjagd-Version unter identischen Bedingungen.
- Keine Messung des Spitzen-Speicherverbrauchs.
- Keine echten GTFS-Import- oder Suchbenchmarks für Winnipeg oder Berlin.
- Kein erfolgreicher Browser-End-to-End-Lauf in der bereitgestellten Browserumgebung.
- Keine Aussage über die Vollständigkeit realer Fahrplandaten, die tatsächliche Betriebsdurchführung oder eine global optimale Linienabdeckung.

Die Messwerte gelten ausschließlich für das kleine künstliche Fixture und die oben genannte Laufzeitumgebung. Sie dürfen nicht auf große Verkehrsnetze hochgerechnet werden.

## Tests erneut ausführen

Im Projektordner:

```bash
node linienjagd-tests/smoke-test.mjs
node linienjagd-tests/realtime-test.mjs
```

Fixture neu erzeugen:

```bash
python linienjagd-tests/generate_fixture.py
```
