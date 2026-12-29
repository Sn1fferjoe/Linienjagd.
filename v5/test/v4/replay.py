"""Independent checker for the pinned Winnipeg archive and the small bus fixtures.
Reject unsupported schedules instead of silently approximating their rules.
"""

import csv, io, json, math, sys
from collections import defaultdict
from datetime import date
from functools import lru_cache
from zipfile import ZipFile


def check(ok, msg):
    if not ok:
        raise ValueError(msg)


def seconds(value):
    h, m, s = map(int, value.split(":"))
    return h * 3600 + m * 60 + s


class Feed:
    def __init__(self, path):
        with ZipFile(path) as z:

            def rows(name):
                filename = name + ".txt"
                if filename in z.namelist():
                    with z.open(filename) as f:
                        yield from csv.DictReader(
                            io.TextIOWrapper(f, encoding="utf-8-sig")
                        )

            self.calendar = list(rows("calendar"))
            self.changes = list(rows("calendar_dates"))
            self.stops = {
                x["stop_id"]: (float(x["stop_lat"]), float(x["stop_lon"]))
                for x in rows("stops")
            }
            self.routes = {
                r["route_id"]
                for r in rows("routes")
                if r["route_type"] == "3"
                and r.get("route_short_name") not in {str(n) for n in range(101, 113)}
            }
            self.trips = {r["trip_id"]: r for r in rows("trips")}
            self.times = defaultdict(dict)
            for r in rows("stop_times"):
                self.times[r["trip_id"]][int(r["stop_sequence"])] = r
            self.links = {
                (x["from_stop_id"], x["to_stop_id"]): int(x["length"])
                for x in rows("pathways")
            }
            transfers = list(rows("transfers"))
            check(
                all(
                    x["transfer_type"] in ("2", "3")
                    and not any(
                        x.get(k)
                        for k in (
                            "from_trip_id",
                            "to_trip_id",
                            "from_route_id",
                            "to_route_id",
                        )
                    )
                    for x in transfers
                ),
                "Unsupported transfer",
            )
            self.rules = {(x["from_stop_id"], x["to_stop_id"]): x for x in transfers}
            check(not list(rows("frequencies")), "Unsupported frequencies")

    @lru_cache(maxsize=16)
    def active(self, d):
        stamp = d.strftime("%Y%m%d")
        ids = {
            x["service_id"]
            for x in self.calendar
            if x["start_date"] <= stamp <= x["end_date"]
            and x[d.strftime("%A").lower()] == "1"
        }
        for x in self.changes:
            if x["date"] == stamp:
                (ids.add if x["exception_type"] == "1" else ids.discard)(
                    x["service_id"]
                )
        return ids

    def walk(self, a, b, opt):
        if a == b:
            return 0, 0
        meters = self.links.get((a, b))
        if meters is None:
            check(opt.get("estimate"), "no published walk")
            lat, lon = map(math.radians, self.stops[a])
            y, x = map(math.radians, self.stops[b])
            hav = (
                math.sin((lat - y) / 2) ** 2
                + math.cos(lat) * math.cos(y) * math.sin((lon - x) / 2) ** 2
            )
            meters = math.ceil(1.3 * 12742000 * math.asin(math.sqrt(hav)))
        check(0 < meters <= opt["limit"], "walk exceeds radius")
        return meters, math.ceil(meters * 3.6 / opt["speed"])

    @lru_cache(maxsize=16)
    def eligible(self, day):
        lines = set()
        for tid, t in self.trips.items():
            if t["service_id"] not in self.active(day) or t["route_id"] in lines:
                continue
            previous = set()
            for _, event in sorted(self.times[tid].items()):
                if event.get("drop_off_type", "") in ("", "0") and previous - {
                    event["stop_id"]
                }:
                    lines.add(t["route_id"])
                    break
                if event.get("pickup_type", "") in ("", "0"):
                    previous.add(event["stop_id"])
        return lines

    def verify(self, plan):
        o, r = plan["options"], plan["itinerary"]
        day = date.fromisoformat(o["date"])
        allowed = self.routes - set(o.get("excluded", []))
        eligible = self.eligible(day) & allowed
        at, now = o["from"], o["start"]
        seen = set()
        meters = 0
        prev = None
        check(r["rides"], "no rides")
        for i, leg in enumerate(r["rides"], 1):
            tid = leg["trip"]
            trip = self.trips[tid]
            when = date.fromisoformat(leg["serviceDate"])
            shift = (when - day).days * 86400
            check(
                trip["service_id"] in self.active(when)
                and trip["route_id"] == leg["route"] in allowed
                and prev != (when, tid),
                f"section {i}: trip",
            )
            a, b = leg["sequence"]
            rows = self.times[tid]
            first, last = rows[a], rows[b]
            u, v = first["stop_id"], last["stop_id"]
            check(
                a < b and u != v and leg["from"]["id"] == u and leg["to"]["id"] == v,
                f"section {i}: endpoints",
            )
            check(
                first.get("pickup_type", "") in ("", "0")
                and last.get("drop_off_type", "") in ("", "0"),
                f"section {i}: boarding",
            )
            check(
                [s["id"] for s in leg["stops"]]
                == [rows[k]["stop_id"] for k in sorted(rows) if a <= k <= b],
                f"section {i}: stop list",
            )
            dep = seconds(first["departure_time"]) + shift
            arr = seconds(last["arrival_time"]) + shift
            length, walk = self.walk(at, u, o)
            check(
                (leg["walk"] or {}).get("meters", 0) == length
                and (leg["walk"] or {}).get("seconds", 0) == walk,
                f"section {i}: walk",
            )
            rule = self.rules.get((at, u), {}) if prev else {}
            check(rule.get("transfer_type") != "3", f"section {i}: forbidden")
            minimum = int(rule.get("min_transfer_time") or 0)
            margin = o["buffer"] if prev else 0
            delay = (
                max(walk + margin, minimum)
                if o.get("rule") == "inclusive"
                else walk + max(margin, minimum)
            )
            check(
                dep >= now + delay and dep <= arr <= o["start"] + o["duration"],
                f"section {i}: connection",
            )
            check(
                dep == leg["dep"]
                and arr == leg["arr"]
                and dep - now - delay == leg["slack"],
                f"section {i}: timetable",
            )
            seen.add(leg["route"])
            check(len(seen) == leg["coverage"], f"section {i}: count")
            at, now, prev = v, arr, (when, tid)
            meters += length
        check(not o.get("to") or o["to"] == at, "wrong destination")
        check(set(o.get("required", [])) <= seen, "missing required route")
        check(
            r["meters"] == meters
            and r["duration"] == now - o["start"]
            and r["transfers"] == len(r["rides"]) - 1,
            "totals",
        )
        check(
            r["coverage"] == len(seen)
            and seen <= eligible
            and len(eligible) == r["total"],
            "coverage",
        )
        return len(seen)


if __name__ == "__main__":
    feed = Feed(sys.argv[1])
    for path in sys.argv[2:]:
        with open(path) as src:
            feed.verify(json.load(src))
    print("Replayed", len(sys.argv) - 2, "itineraries")
