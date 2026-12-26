# Cloudflare-Worker für Linienjagd 3.0

Der Worker löst das CORS-Problem für die beiden eingebauten GTFS-Quellen durch einen eigenen, fest begrenzten Server-Endpunkt. Er akzeptiert **keine frei wählbaren Ziel-URLs**.

## Einmalige Einrichtung über das Cloudflare-Dashboard

1. Bei Cloudflare anmelden und **Workers & Pages** öffnen.
2. **Create application** → **Create Worker** wählen und ihn `linienjagd-feed-proxy` nennen.
3. Im Code-Editor den Beispielcode vollständig durch den Inhalt von `cloudflare-worker.js` ersetzen.
4. **Deploy** wählen.
5. Die angezeigte Worker-Adresse kopieren, zum Beispiel `https://linienjagd-feed-proxy.DEIN-KONTO.workers.dev`.
6. Die Adresse zunächst direkt im Browser mit `/health` testen. Erwartet wird eine JSON-Antwort mit `ok: true` und `service: linienjagd-feed-proxy`.
7. Linienjagd auf GitHub Pages öffnen. Unter **Fahrplan & Datenquelle** diese Adresse in **Cloudflare Worker URL** einfügen und **Proxy speichern & testen** drücken.
8. Danach **Aktuelle Daten laden** drücken.

## Endpunkte

- `GET /health` – Verbindungstest.
- `GET /feed/winnipeg` – offizieller Winnipeg-Transit-GTFS-Download.
- `GET /feed/vbb` – VBB-GTFS-Quelle.
- `GET /rt/vbb` – VBB-GTFS-Realtime.

## Sicherheit und Grenzen

- Der Worker verwendet eine feste Allowlist. Er ist kein offener Proxy und leitet keine beliebigen URLs weiter.
- Es werden keine Zugangsdaten oder privaten Tokens benötigt.
- Winnipeg hat in dieser Konfiguration keinen bestätigten öffentlichen GTFS-Realtime-Protobuf-Endpunkt. Der Worker erfindet dafür keinen.
- Eigene GTFS-URLs laufen weiterhin direkt vom Browser aus und brauchen CORS-Freigabe; alternativ die ZIP-Datei manuell hochladen.
- Der statische GTFS-Feed wird am Cloudflare-Edge bis zu 30 Minuten zwischengespeichert, Realtime-Daten nur sehr kurz. Die lokale IndexedDB speichert zusätzlich den letzten erfolgreichen Download auf deinem Gerät.

## Alternative: Wrangler CLI

Im Ordner mit `cloudflare-worker.js` und `wrangler.toml`:

```bash
npx wrangler login
npx wrangler deploy
```

Die Dashboard-Methode ist für den einmaligen Einsatz ohne lokale Entwicklungsumgebung ausreichend.
