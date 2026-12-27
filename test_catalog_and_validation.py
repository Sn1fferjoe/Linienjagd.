import io
import json
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.main import mdb_rank, parse_mdb_feed, transitland_feed_id, validate_gtfs_zip


def row(source_id, city, state, cc, bbox):
    return {
        "mdb_source_id": source_id,
        "data_type": "gtfs",
        "status": "active",
        "name": city + " Transit",
        "provider": city + " Transit Authority",
        "is_official": "true",
        "location.country_code": cc,
        "location.subdivision_name": state,
        "location.municipality": city,
        "location.bounding_box.minimum_latitude": str(bbox[0]),
        "location.bounding_box.maximum_latitude": str(bbox[1]),
        "location.bounding_box.minimum_longitude": str(bbox[2]),
        "location.bounding_box.maximum_longitude": str(bbox[3]),
        "urls.latest": json.dumps({"url": "https://feeds.example.org/gtfs.zip", "authentication_type": "0"}),
    }


def test_city_catalog_matching_fixtures():
    fixtures = [
        ("Winnipeg", "Manitoba", "CA", 49.895, -97.138, (-20, 80, -140, -50)),
        ("Berlin", "Berlin", "DE", 52.52, 13.405, (52.0, 53.0, 12.5, 13.9)),
        ("Toronto", "Ontario", "CA", 43.653, -79.383, (43.0, 44.0, -80.0, -79.0)),
        ("London", "England", "GB", 51.507, -0.128, (51.2, 51.8, -0.6, 0.3)),
    ]
    for index, (city, state, cc, lat, lon, bbox) in enumerate(fixtures, start=1):
        feed = parse_mdb_feed(row(index, city, state, cc, bbox))
        assert feed is not None
        assert feed["downloadable"] is True
        assert mdb_rank(feed, city, state, cc, lat, lon) >= 150


def test_transitland_onestop_identifier_keeps_tildes():
    assert transitland_feed_id("f-transport~for~london") == "tld-f-transport~for~london"


def test_wrong_country_is_rejected_by_rank():
    feed = parse_mdb_feed(row(9, "Winnipeg", "Manitoba", "CA", (49, 51, -99, -95)))
    assert feed is not None
    assert mdb_rank(feed, "Winnipeg", "Manitoba", "US", 49.895, -97.138) < 0


def test_auth_protected_feed_is_not_downloadable():
    source = row(10, "Winnipeg", "Manitoba", "CA", (49, 51, -99, -95))
    source["urls.latest"] = json.dumps({"url": "https://feeds.example.org/protected.zip", "authentication_type": "header"})
    feed = parse_mdb_feed(source)
    assert feed is not None
    assert feed["loginRequired"] is True
    assert feed["downloadable"] is False
    assert "downloadUrl" not in feed


def make_zip(path: Path, include_required=True):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        names = ["stops.txt", "routes.txt", "trips.txt", "stop_times.txt", "calendar_dates.txt"]
        if not include_required:
            names.remove("stop_times.txt")
        for name in names:
            archive.writestr(name, "header\nvalue\n")


def test_valid_gtfs_archive(tmp_path):
    path = tmp_path / "sample.zip"
    make_zip(path)
    validate_gtfs_zip(str(path))


def test_missing_gtfs_file_is_rejected(tmp_path):
    path = tmp_path / "bad.zip"
    make_zip(path, include_required=False)
    try:
        validate_gtfs_zip(str(path))
    except Exception as exc:
        assert "stop_times.txt" in str(exc)
    else:
        raise AssertionError("Invalid GTFS archive was accepted")


def test_invalid_zip_is_rejected(tmp_path):
    path = tmp_path / "not-a-zip.zip"
    path.write_text("not a zip")
    try:
        validate_gtfs_zip(str(path))
    except Exception as exc:
        assert "ZIP" in str(exc).upper()
    else:
        raise AssertionError("Invalid ZIP was accepted")


def test_zip_path_traversal_is_rejected(tmp_path):
    path = tmp_path / "unsafe.zip"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in ["stops.txt", "routes.txt", "trips.txt", "stop_times.txt", "calendar_dates.txt"]:
            archive.writestr(name, "header\nvalue\n")
        archive.writestr("../outside.txt", "nope")
    try:
        validate_gtfs_zip(str(path))
    except Exception as exc:
        assert "Dateipfad" in getattr(exc, "detail", str(exc))
    else:
        raise AssertionError("ZIP path traversal was accepted")


def test_public_download_url_rejects_plain_http():
    from app.main import validate_public_https_url
    try:
        validate_public_https_url("http://example.org/feed.zip")
    except Exception as exc:
        assert "sichere öffentliche" in str(exc)
    else:
        raise AssertionError("An insecure HTTP download URL was accepted")


def test_api_health_endpoint(monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app
    with TestClient(app) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["ok"] is True


def test_city_search_api_returns_geocoder_places(monkeypatch):
    from fastapi.testclient import TestClient
    from app import main as api

    async def fake_search(query, limit=8):
        return [{"name": "Winnipeg", "state": "Manitoba", "country": "Canada", "countryCode": "CA",
                 "label": "Winnipeg, Manitoba, Canada", "lat": 49.895, "lon": -97.138}]

    monkeypatch.setattr(api, "photon_search", fake_search)
    with TestClient(api.app) as client:
        response = client.get("/api/cities/search", params={"q": "Winnipeg"})
    assert response.status_code == 200
    assert response.json()["places"][0]["name"] == "Winnipeg"


def test_feed_search_api_hides_upstream_download_urls(monkeypatch):
    from fastapi.testclient import TestClient
    from app import main as api

    async def fake_catalog():
        return [row(717, "Winnipeg", "Manitoba", "CA", (49, 51, -99, -95))]

    monkeypatch.delenv("TRANSITLAND_API_KEY", raising=False)
    monkeypatch.setattr(api, "get_mobility_catalog", fake_catalog)
    with TestClient(api.app) as client:
        response = client.get("/api/feeds/search", params={"city": "Winnipeg", "lat": 49.895, "lon": -97.138,
                                                              "state": "Manitoba", "country_code": "CA"})
    assert response.status_code == 200
    feed = response.json()["feeds"][0]
    assert feed["id"] == "mdb-717"
    assert feed["downloadable"] is True
    assert "downloadUrl" not in feed
