from __future__ import annotations

import asyncio
import hmac
import csv
import ipaddress
import io
import json
import logging
import os
import re
import socket
import tempfile
import time
import unicodedata
import zipfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator
from urllib.parse import urljoin, urlparse

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse

LOG = logging.getLogger("linienjagd")
logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))

MOBILITY_CSV_URL = "https://files.mobilitydatabase.org/feeds_v2.csv"
TRANSITLAND_API = "https://transit.land/api/v2/rest"
PHOTON_API = "https://photon.komoot.io/api/"
CATALOG_TTL = int(os.getenv("CATALOG_TTL_SECONDS", "14400"))
GEOCODE_TTL = int(os.getenv("GEOCODE_TTL_SECONDS", "86400"))
MAX_DOWNLOAD_MB = int(os.getenv("MAX_DOWNLOAD_MB", "150"))
MAX_ZIP_ENTRIES = int(os.getenv("MAX_ZIP_ENTRIES", "50000"))
MAX_UNCOMPRESSED_MB = int(os.getenv("MAX_UNCOMPRESSED_MB", "1800"))
MAX_COMPRESSION_RATIO = int(os.getenv("MAX_COMPRESSION_RATIO", "500"))
HTTP_TIMEOUT = httpx.Timeout(connect=8.0, read=70.0, write=15.0, pool=10.0)

_http: httpx.AsyncClient | None = None
_catalog_rows: list[dict[str, str]] | None = None
_catalog_at = 0.0
_catalog_lock = asyncio.Lock()
_geocode_cache: dict[str, tuple[float, Any]] = {}
_feed_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_feed_cache_lock = asyncio.Lock()
_download_slots = asyncio.Semaphore(3)
_rate_events: dict[str, list[float]] = {}


@asynccontextmanager
async def lifespan(_: FastAPI):
    global _http
    _http = httpx.AsyncClient(timeout=HTTP_TIMEOUT, follow_redirects=False, headers={"User-Agent": "Linienjagd/2.0 (+https://github.com/)"})
    yield
    await _http.aclose()


app = FastAPI(title="Linienjagd Transit Data API", version="2.0.0", lifespan=lifespan)


@app.middleware("http")
async def request_guard(request: Request, call_next):
    path = request.url.path
    if path == "/health":
        return await call_next(request)
    expected = os.getenv("GATEWAY_TOKEN", "").strip()
    if expected:
        supplied = request.headers.get("x-lj-gateway-token", "")
        if not hmac.compare_digest(expected, supplied):
            return JSONResponse(status_code=403, content={"detail": "Request must pass through the configured API gateway."})
    client_ip = request.headers.get("x-lj-client-ip") or (request.client.host if request.client else "unknown")
    now = time.time()
    limit = int(os.getenv("DOWNLOADS_PER_MINUTE", "6")) if path.endswith("/download") else int(os.getenv("REQUESTS_PER_MINUTE", "45"))
    recent = [stamp for stamp in _rate_events.get(client_ip, []) if now - stamp < 60]
    if len(recent) >= limit:
        return JSONResponse(status_code=429, content={"detail": "Zu viele Anfragen. Bitte kurz warten und erneut versuchen."}, headers={"Retry-After": "60"})
    recent.append(now)
    _rate_events[client_ip] = recent
    # Bound the in-memory limiter when many one-off IPs hit the service.
    if len(_rate_events) > 5000:
        for key in list(_rate_events)[:1000]:
            if not _rate_events[key] or now - _rate_events[key][-1] > 120:
                _rate_events.pop(key, None)
    return await call_next(request)


origins = [x.strip() for x in os.getenv("FRONTEND_ORIGINS", "").split(",") if x.strip()]
if origins:
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "OPTIONS"], allow_headers=["Accept", "Content-Type"], max_age=600)
else:
    # The Cloudflare Worker is the intended public entry point. Local direct dev is enabled.
    app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:8000", "http://127.0.0.1:8000"], allow_methods=["GET", "OPTIONS"], allow_headers=["Accept", "Content-Type"], max_age=600)


def norm(value: Any) -> str:
    value = unicodedata.normalize("NFKD", str(value or "").casefold())
    return "".join(c for c in value if not unicodedata.combining(c) and c.isalnum())


def transitland_feed_id(onestop_id: str) -> str:
    """Keep Transitland's tilde-delimited identifiers intact in public feed IDs."""
    safe = re.sub(r"[^A-Za-z0-9~-]", "", str(onestop_id or ""))
    if not re.fullmatch(r"[A-Za-z0-9~-]{3,100}", safe):
        raise ValueError("Ungültige Transitland-Feed-ID.")
    return "tld-" + safe


def parse_json_cell(value: Any) -> Any:
    if value is None:
        return None
    s = str(value).strip()
    if not s:
        return None
    try:
        return json.loads(s)
    except (TypeError, json.JSONDecodeError):
        return s


def row_field(row: dict[str, str], name: str, default: str = "") -> str:
    return str(row.get(name, default) or default).strip()


def parse_mdb_feed(row: dict[str, str]) -> dict[str, Any] | None:
    source_id = row_field(row, "mdb_source_id")
    data_type = row_field(row, "data_type").lower()
    if not source_id or data_type not in ("gtfs", ""):
        return None
    status = row_field(row, "status").lower()
    if status in {"inactive", "deprecated", "development", "archived", "unpublished"}:
        return None

    latest = parse_json_cell(row.get("urls.latest"))
    direct = parse_json_cell(row.get("urls.direct_download"))
    if isinstance(latest, dict):
        download_url = latest.get("url") or latest.get("download_url") or ""
        latest_license = latest.get("license")
        auth = latest.get("authentication_type")
    else:
        download_url = str(latest or "") if isinstance(latest, str) else ""
        latest_license = None
        auth = None
    if not download_url:
        if isinstance(direct, dict):
            download_url = direct.get("url") or direct.get("download_url") or ""
        else:
            download_url = str(direct or "") if isinstance(direct, str) else ""

    if not download_url:
        return None
    try:
        u = urlparse(download_url)
        if u.scheme != "https" or not u.hostname or u.username or u.password:
            return None
    except ValueError:
        return None

    auth = auth if auth is not None else parse_json_cell(row.get("urls.authentication_type"))
    auth_text = str(auth or "").strip().lower()
    if auth_text not in {"", "0", "none", "no", "false"}:
        return {
            "id": f"mdb-{source_id}", "source": "Mobility Database", "name": row_field(row, "name") or row_field(row, "provider") or f"Feed {source_id}",
            "provider": row_field(row, "provider"), "countryCode": row_field(row, "location.country_code").upper(),
            "municipality": row_field(row, "location.municipality"), "subdivision": row_field(row, "location.subdivision_name"),
            "official": row_field(row, "is_official").lower() in {"true", "1", "yes"}, "status": status or "unknown",
            "downloadable": False, "loginRequired": True, "authInfoUrl": str(parse_json_cell(row.get("urls.authentication_info")) or ""),
            "updatedAt": None, "license": str(latest_license or parse_json_cell(row.get("urls.license")) or ""),
        }
    return {
        "id": f"mdb-{source_id}", "source": "Mobility Database", "name": row_field(row, "name") or row_field(row, "provider") or f"Feed {source_id}",
        "provider": row_field(row, "provider"), "countryCode": row_field(row, "location.country_code").upper(),
        "municipality": row_field(row, "location.municipality"), "subdivision": row_field(row, "location.subdivision_name"),
        "official": row_field(row, "is_official").lower() in {"true", "1", "yes"}, "status": status or "unknown",
        "downloadable": True, "loginRequired": False, "authInfoUrl": "", "downloadUrl": download_url,
        "updatedAt": None, "license": str(latest_license or parse_json_cell(row.get("urls.license")) or ""),
        "bbox": {
            "minLat": row_field(row, "location.bounding_box.minimum_latitude"),
            "maxLat": row_field(row, "location.bounding_box.maximum_latitude"),
            "minLon": row_field(row, "location.bounding_box.minimum_longitude"),
            "maxLon": row_field(row, "location.bounding_box.maximum_longitude"),
        },
    }


async def get_mobility_catalog(force: bool = False) -> list[dict[str, str]]:
    global _catalog_rows, _catalog_at
    now = time.time()
    if _catalog_rows is not None and not force and now - _catalog_at < CATALOG_TTL:
        return _catalog_rows
    async with _catalog_lock:
        now = time.time()
        if _catalog_rows is not None and not force and now - _catalog_at < CATALOG_TTL:
            return _catalog_rows
        if _http is None:
            raise RuntimeError("HTTP client is not ready")
        try:
            response = await _http.get(MOBILITY_CSV_URL, timeout=httpx.Timeout(40, connect=8))
            response.raise_for_status()
            if len(response.content) > 70 * 1024 * 1024:
                raise ValueError("Mobility Database catalog is unexpectedly large")
            text = response.content.decode("utf-8-sig", errors="replace")
            rows = list(csv.DictReader(io.StringIO(text)))
            if not rows or "mdb_source_id" not in rows[0]:
                raise ValueError("Mobility Database catalog has an unsupported CSV schema")
            _catalog_rows, _catalog_at = rows, now
            LOG.info("Mobility Database catalog refreshed: %d rows", len(rows))
            return rows
        except Exception:
            if _catalog_rows is not None:
                LOG.warning("Mobility Database catalog refresh failed; using cached catalog")
                return _catalog_rows
            raise


def bbox_contains(feed: dict[str, Any], lat: float | None, lon: float | None) -> bool:
    if lat is None or lon is None:
        return False
    box = feed.get("bbox") or {}
    try:
        return float(box["minLat"]) <= lat <= float(box["maxLat"]) and float(box["minLon"]) <= lon <= float(box["maxLon"])
    except (TypeError, ValueError, KeyError):
        return False


def mdb_rank(feed: dict[str, Any], city: str, state: str, country: str, lat: float | None, lon: float | None) -> int:
    city_n, state_n = norm(city), norm(state)
    municipality, subdivision = norm(feed.get("municipality")), norm(feed.get("subdivision"))
    title = norm(" ".join([feed.get("name", ""), feed.get("provider", "")]))
    if country and feed.get("countryCode") and feed["countryCode"].upper() != country.upper():
        return -999
    score = 0
    if city_n and municipality:
        if city_n == municipality:
            score += 125
        elif city_n in municipality or municipality in city_n:
            score += 92
        elif city_n in title:
            score += 68
    if state_n and subdivision and (state_n == subdivision or state_n in subdivision or subdivision in state_n):
        score += 32
    if bbox_contains(feed, lat, lon):
        score += 48
    elif feed.get("countryCode") and country and feed["countryCode"].upper() == country.upper():
        score += 2
    if feed.get("official"):
        score += 12
    if feed.get("status") == "active":
        score += 8
    if not feed.get("downloadable"):
        score -= 40
    return score


async def photon_search(query: str, limit: int = 8) -> list[dict[str, Any]]:
    key = norm(query)
    cached = _geocode_cache.get(key)
    now = time.time()
    if cached and cached[0] > now:
        return cached[1]
    if _http is None:
        raise RuntimeError("HTTP client is not ready")
    response = await _http.get(PHOTON_API, params={"q": query, "limit": limit, "lang": "en"}, headers={"Accept": "application/geo+json"}, timeout=httpx.Timeout(12, connect=5))
    response.raise_for_status()
    features = response.json().get("features", [])
    results: list[dict[str, Any]] = []
    seen: set[str] = set()
    for feature in features:
        props = feature.get("properties") or {}
        name = props.get("city") or props.get("name") or props.get("locality") or props.get("municipality") or props.get("county")
        if not name:
            continue
        coords = (feature.get("geometry") or {}).get("coordinates") or []
        if len(coords) < 2:
            continue
        country = props.get("country") or ""
        country_code = str(props.get("countrycode") or props.get("country_code") or "").upper()
        state = props.get("state") or props.get("region") or props.get("province") or ""
        district = props.get("district") or props.get("county") or ""
        label = ", ".join(x for x in [str(name), str(state), str(country)] if x)
        unique = norm(label)
        if unique in seen:
            continue
        seen.add(unique)
        results.append({"name": str(name), "state": str(state), "district": str(district), "country": str(country), "countryCode": country_code,
                        "label": label, "lat": float(coords[1]), "lon": float(coords[0]), "placeType": props.get("type") or "place"})
    _geocode_cache[key] = (now + GEOCODE_TTL, results)
    return results


async def search_transitland(city: str, lat: float | None, lon: float | None, country: str) -> list[dict[str, Any]]:
    token = os.getenv("TRANSITLAND_API_KEY", "").strip()
    if not token or _http is None:
        return []
    params: dict[str, Any] = {"spec": "gtfs", "search": city, "limit": 30}
    if lat is not None and lon is not None:
        params.update({"lat": lat, "lon": lon, "radius": 60000})
    response = await _http.get(f"{TRANSITLAND_API}/feeds", params=params, headers={"apikey": token}, timeout=httpx.Timeout(20, connect=7))
    response.raise_for_status()
    feeds = response.json().get("feeds", [])
    out: list[dict[str, Any]] = []
    for item in feeds:
        urls = item.get("urls") or {}
        auth = item.get("authorization") or {}
        if auth.get("type"):
            continue
        one_stop = item.get("onestop_id") or str(item.get("id") or "")
        if not one_stop:
            continue
        try:
            feed_id = transitland_feed_id(one_stop)
        except ValueError:
            continue
        static = urls.get("static_current") or ""
        license_data = item.get("license") or {}
        redistribution = str(license_data.get("redistribution_allowed") or "").lower()
        archive_enabled = os.getenv("TRANSITLAND_ALLOW_ARCHIVE_DOWNLOADS", "false").lower() == "true"
        downloadable = (bool(static) and redistribution != "no") or (archive_enabled and redistribution in {"yes", "true", "1"})
        out.append({"id": feed_id, "source": "Transitland", "name": item.get("name") or one_stop,
                    "provider": item.get("associated_operators", [{}])[0].get("name", "") if item.get("associated_operators") else "",
                    "countryCode": country, "municipality": "", "subdivision": "", "official": False, "status": "catalogued",
                    "downloadable": downloadable, "loginRequired": False, "downloadUrl": static, "transitlandKey": one_stop,
                    "transitlandArchiveAllowed": redistribution in {"yes", "true", "1"}, "license": license_data.get("spdx_identifier") or license_data.get("url") or "",
                    "updatedAt": ((item.get("feed_state") or {}).get("feed_version") or {}).get("fetched_at")})
    return out


@app.get("/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "service": "linienjagd-data-api", "version": "2.0.0", "mobilityDatabaseCatalog": _catalog_rows is not None,
            "transitlandFallbackConfigured": bool(os.getenv("TRANSITLAND_API_KEY"))}


@app.get("/api/cities/search")
async def cities_search(q: str = Query(min_length=2, max_length=100), limit: int = Query(default=8, ge=1, le=12)) -> dict[str, Any]:
    try:
        places = await photon_search(q.strip(), limit)
        return {"ok": True, "query": q, "places": places, "provider": "Photon / OpenStreetMap"}
    except (httpx.HTTPError, ValueError) as exc:
        LOG.warning("Geocoding failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="Die Ortssuche ist vorübergehend nicht erreichbar.") from exc


@app.get("/api/feeds/search")
async def feeds_search(city: str = Query(min_length=2, max_length=100), lat: float | None = None, lon: float | None = None,
                       state: str = "", country_code: str = "") -> dict[str, Any]:
    try:
        rows = await get_mobility_catalog()
        candidates: list[tuple[int, dict[str, Any]]] = []
        for row in rows:
            feed = parse_mdb_feed(row)
            if not feed:
                continue
            score = mdb_rank(feed, city, state, country_code, lat, lon)
            if score >= 22:
                candidates.append((score, feed))
        candidates.sort(key=lambda x: (x[0], x[1].get("official", False)), reverse=True)
        selected = [f for _, f in candidates[:12]]
        selected_ids = {x["id"] for x in selected}
        transitland_used = False
        if len([x for x in selected if x.get("downloadable")]) < 3 and os.getenv("TRANSITLAND_API_KEY"):
            try:
                fallback = await search_transitland(city, lat, lon, country_code)
                for feed in fallback:
                    if feed["id"] not in selected_ids:
                        selected.append(feed)
                transitland_used = bool(fallback)
            except httpx.HTTPError as exc:
                LOG.warning("Transitland fallback failed: %s", type(exc).__name__)
        # URLs are not returned to the browser. The browser can only call this API's fixed download route.
        public = [{k: v for k, v in f.items() if k not in {"downloadUrl", "bbox", "transitlandKey", "transitlandArchiveAllowed"}} for f in selected]
        return {"ok": True, "city": city, "feeds": public, "sources": ["Mobility Database"] + (["Transitland"] if transitland_used else []),
                "catalogUpdatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(_catalog_at)),
                "transitlandKeyConfigured": bool(os.getenv("TRANSITLAND_API_KEY")),
                "message": "Keine passende Quelle gefunden." if not public else "Fahrplandaten gefunden."}
    except (httpx.HTTPError, ValueError, RuntimeError) as exc:
        LOG.warning("Feed discovery failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="Der öffentliche GTFS-Katalog ist vorübergehend nicht erreichbar.") from exc


async def _resolve_feed(feed_id: str) -> dict[str, Any]:
    if feed_id.startswith("mdb-"):
        source_id = feed_id[4:]
        if not source_id.isdigit():
            raise HTTPException(status_code=400, detail="Ungültige Feed-ID.")
        try:
            rows = await get_mobility_catalog()
        except Exception as exc:
            raise HTTPException(status_code=502, detail="Mobility-Database-Katalog nicht erreichbar.") from exc
        for row in rows:
            if row_field(row, "mdb_source_id") == source_id:
                feed = parse_mdb_feed(row)
                if feed and feed.get("downloadable"):
                    return feed
        raise HTTPException(status_code=404, detail="Der Feed ist nicht mehr aktiv oder benötigt eine Anmeldung.")
    if feed_id.startswith("tld-"):
        key = feed_id[4:]
        if not re.fullmatch(r"[A-Za-z0-9~-]{3,100}", key):
            raise HTTPException(status_code=400, detail="Ungültige Transitland-ID.")
        token = os.getenv("TRANSITLAND_API_KEY", "").strip()
        if not token or _http is None:
            raise HTTPException(status_code=503, detail="Transitland ist nicht aktiviert. Ein API-Schlüssel muss serverseitig eingetragen werden.")
        resp = await _http.get(f"{TRANSITLAND_API}/feeds/{key}", headers={"apikey": token}, timeout=httpx.Timeout(20, connect=7))
        if resp.status_code == 404:
            raise HTTPException(status_code=404, detail="Transitland-Feed wurde nicht gefunden.")
        resp.raise_for_status()
        body = resp.json()
        item = body.get("feed") or ((body.get("feeds") or [body])[0])
        authorization = item.get("authorization") or {}
        if authorization.get("type"):
            raise HTTPException(status_code=403, detail="Dieser Transitland-Feed benötigt zusätzliche Zugangsdaten des Betreibers.")
        urls = item.get("urls") or {}
        static_url = urls.get("static_current") or ""
        license_data = item.get("license") or {}
        redistribution = str(license_data.get("redistribution_allowed") or "").lower()
        if static_url and redistribution != "no":
            return {"id": feed_id, "name": item.get("name") or key, "downloadUrl": static_url, "source": "Transitland agency URL", "license": license_data.get("spdx_identifier") or ""}
        if redistribution in {"yes", "true", "1"}:
            return {"id": feed_id, "name": item.get("name") or key, "downloadUrl": f"{TRANSITLAND_API}/feeds/{key}/download_latest_feed_version", "source": "Transitland archive", "license": license_data.get("spdx_identifier") or "", "transitland": True}
        raise HTTPException(status_code=403, detail="Transitland darf diesen Feed laut Lizenz nicht zum Download weitergeben.")
    raise HTTPException(status_code=400, detail="Unbekannter Datenquellentyp.")


def validate_public_https_url(url: str) -> None:
    try:
        p = urlparse(url)
        if p.scheme != "https" or not p.hostname or p.username or p.password or p.port not in (None, 443):
            raise ValueError("Nur öffentliche HTTPS-Adressen auf Port 443 sind zulässig.")
        host = p.hostname.rstrip(".").lower()
        if host in {"localhost", "metadata.google.internal"} or host.endswith((".localhost", ".local", ".internal")):
            raise ValueError("Private Hostnamen sind nicht zulässig.")
        # Reject IP literals and DNS records resolving to non-global addresses.
        try:
            addresses = {ipaddress.ip_address(host)}
        except ValueError:
            records = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            addresses = {ipaddress.ip_address(record[4][0]) for record in records}
        if not addresses or any(not a.is_global for a in addresses):
            raise ValueError("Nicht öffentliche Netzwerkadressen sind nicht zulässig.")
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail="Die Quelle enthält keine sichere öffentliche Download-Adresse.") from exc


async def fetch_safe_to_temp(url: str, max_bytes: int, auth_headers: dict[str, str] | None = None) -> tuple[str, int, str]:
    if _http is None:
        raise HTTPException(status_code=503, detail="HTTP-Client nicht bereit.")
    current = url
    temp = tempfile.NamedTemporaryFile(prefix="lj-feed-", suffix=".zip", delete=False)
    path = temp.name
    total = 0
    content_type = "application/zip"
    try:
        for redirect in range(5):
            validate_public_https_url(current)
            request_headers = {"Accept": "application/zip, application/octet-stream"}
            host = (urlparse(current).hostname or "").lower()
            if auth_headers and (host == "transit.land" or host.endswith(".transit.land")):
                request_headers.update(auth_headers)
            async with _http.stream("GET", current, headers=request_headers, timeout=HTTP_TIMEOUT) as response:
                if response.status_code in {301, 302, 303, 307, 308}:
                    location = response.headers.get("location")
                    if not location or redirect == 4:
                        raise HTTPException(status_code=502, detail="Zu viele oder ungültige Weiterleitungen.")
                    current = urljoin(current, location)
                    continue
                if response.status_code == 401 or response.status_code == 403:
                    raise HTTPException(status_code=403, detail="Der Betreiber verweigert den Download.")
                if response.status_code == 404:
                    raise HTTPException(status_code=404, detail="Die Feed-Datei existiert nicht mehr.")
                if response.status_code == 429:
                    raise HTTPException(status_code=429, detail="Die Quelle begrenzt gerade Downloads. Bitte später erneut versuchen.")
                if response.status_code >= 400:
                    raise HTTPException(status_code=502, detail=f"Die Datenquelle antwortet mit HTTP {response.status_code}.")
                length = response.headers.get("content-length")
                if length and int(length) > max_bytes:
                    raise HTTPException(status_code=413, detail=f"Der Fahrplan ist größer als {MAX_DOWNLOAD_MB} MB.")
                content_type = response.headers.get("content-type", "application/zip")
                async for chunk in response.aiter_bytes(1024 * 256):
                    total += len(chunk)
                    if total > max_bytes:
                        raise HTTPException(status_code=413, detail=f"Der Fahrplan ist größer als {MAX_DOWNLOAD_MB} MB.")
                    temp.write(chunk)
                break
        else:
            raise HTTPException(status_code=502, detail="Download-Weiterleitung konnte nicht aufgelöst werden.")
        temp.flush()
        temp.close()
        validate_gtfs_zip(path)
        return path, total, content_type
    except Exception:
        temp.close()
        try:
            os.unlink(path)
        except OSError:
            pass
        raise


def validate_gtfs_zip(path: str) -> None:
    try:
        with zipfile.ZipFile(path, "r") as archive:
            infos = archive.infolist()
            if not infos or len(infos) > MAX_ZIP_ENTRIES:
                raise ValueError("Das ZIP-Archiv enthält keine Dateien oder zu viele Einträge.")
            names: set[str] = set()
            uncompressed = 0
            compressed = 0
            for info in infos:
                name = info.filename.replace("\\", "/")
                if name.startswith("/") or ".." in Path(name).parts:
                    raise ValueError("Das Archiv enthält einen unsicheren Dateipfad.")
                if info.is_dir():
                    continue
                names.add(name.lower().split("/")[-1])
                uncompressed += info.file_size
                compressed += max(1, info.compress_size)
                if info.file_size < 0 or info.file_size > MAX_UNCOMPRESSED_MB * 1024 * 1024:
                    raise ValueError("Eine Datei im Archiv überschreitet die Sicherheitsgrenze.")
            if uncompressed > MAX_UNCOMPRESSED_MB * 1024 * 1024:
                raise ValueError("Das entpackte Archiv wäre zu groß.")
            if compressed and uncompressed / compressed > MAX_COMPRESSION_RATIO:
                raise ValueError("Das Archiv hat ein ungewöhnlich hohes Kompressionsverhältnis.")
            required = {"stops.txt", "routes.txt", "trips.txt", "stop_times.txt"}
            missing = sorted(required - names)
            if missing:
                raise ValueError("GTFS-Pflichtdateien fehlen: " + ", ".join(missing))
            if "calendar.txt" not in names and "calendar_dates.txt" not in names:
                raise ValueError("calendar.txt oder calendar_dates.txt fehlt.")
    except zipfile.BadZipFile as exc:
        raise HTTPException(status_code=422, detail="Der Download ist keine gültige GTFS-ZIP-Datei.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/api/feeds/{feed_id}/download")
async def download_feed(feed_id: str, request: Request):
    async with _download_slots:
        feed = await _resolve_feed(feed_id)
        url = str(feed.get("downloadUrl") or "")
        validate_public_https_url(url)
        max_bytes = MAX_DOWNLOAD_MB * 1024 * 1024
        auth_headers = {}
        if feed.get("transitland"):
            token = os.getenv("TRANSITLAND_API_KEY", "").strip()
            if not token:
                raise HTTPException(status_code=503, detail="Transitland-Archivdownload ist nicht aktiviert.")
            auth_headers["apikey"] = token
        path, total, content_type = await fetch_safe_to_temp(url, max_bytes, auth_headers or None)
        filename = re.sub(r"[^A-Za-z0-9._-]+", "_", str(feed.get("name") or feed_id)).strip("._")[:80] or "gtfs"

        async def file_stream() -> AsyncIterator[bytes]:
            try:
                with open(path, "rb") as handle:
                    while True:
                        chunk = handle.read(256 * 1024)
                        if not chunk:
                            break
                        yield chunk
            finally:
                try:
                    os.unlink(path)
                except OSError:
                    pass

        headers = {"Content-Length": str(total), "Content-Disposition": f'attachment; filename="{filename}.zip"',
                   "Cache-Control": "public, max-age=900", "X-LJ-Source": str(feed.get("source") or "GTFS"),
                   "X-LJ-Feed-Name": filename, "X-LJ-Validated": "true"}
        return StreamingResponse(file_stream(), media_type="application/zip", headers=headers)


@app.get("/api/feeds/{feed_id}")
async def feed_details(feed_id: str):
    feed = await _resolve_feed(feed_id)
    return {k: v for k, v in feed.items() if k not in {"downloadUrl", "bbox", "transitlandKey"}}


@app.exception_handler(Exception)
async def unexpected_error(_: Request, exc: Exception):
    LOG.exception("Unexpected API error: %s", type(exc).__name__)
    return JSONResponse(status_code=500, content={"detail": "Interner Serverfehler. Bitte Request-ID aus dem Serverlog prüfen."})
