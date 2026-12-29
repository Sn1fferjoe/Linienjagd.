"""Exhaust all journeys of the tiny GTFS bus fixtures, with a hard safety cap."""

import sys, json
from datetime import date
from replay import Feed, seconds


def exact(f, o):
    if len(f.trips) > 12:
        raise ValueError("Small test feeds only")
    active = f.active(date.fromisoformat(o["date"]))
    rides = []
    for tid, trip in f.trips.items():
        line = trip["route_id"]
        if (
            line not in f.routes
            or trip["service_id"] not in active
            or line in o.get("excluded", [])
        ):
            continue
        stops = f.times[tid]
        for i, a in stops.items():
            for j, b in stops.items():
                if (
                    j <= i
                    or a["stop_id"] == b["stop_id"]
                    or a.get("pickup_type", "") not in ("", "0")
                    or b.get("drop_off_type", "") not in ("", "0")
                ):
                    continue
                rides.append(
                    (
                        tid,
                        line,
                        a["stop_id"],
                        b["stop_id"],
                        seconds(a["departure_time"]),
                        seconds(b["arrival_time"]),
                    )
                )
    count = 0
    best = None

    def visit(at, ready, seen, path, meters):
        nonlocal count, best
        count += 1
        if count > 100000:
            raise RuntimeError("Incomplete enumeration")
        if (
            path
            and (not o.get("to") or o["to"] == at)
            and set(o.get("required", [])) <= seen
        ):
            item = (-len(seen), ready, len(path), meters, path)
            if best is None or item < best:
                best = item
        for tid, line, u, v, d, a in rides:
            if (
                (path and path[-1] == tid)
                or d < ready
                or a <= d
                or a > o["start"] + o["duration"]
            ):
                continue
            try:
                m, w = f.walk(at, u, o)
            except ValueError:
                continue
            rule = f.rules.get((at, u), {}) if path else {}
            if rule.get("transfer_type") == "3":
                continue
            margin = o["buffer"] if path else 0
            minimum = int(rule.get("min_transfer_time") or 0)
            wait = (
                max(w + margin, minimum)
                if o.get("rule") == "inclusive"
                else w + max(margin, minimum)
            )
            if d >= ready + wait:
                visit(v, a, seen | {line}, path + [tid], meters + m)

    visit(o["from"], o["start"], set(), [], 0)
    return {
        "states": count,
        "coverage": -best[0] if best else 0,
        "path": best[-1] if best else [],
    }


if __name__ == "__main__":
    f = Feed(sys.argv[1])
    plan = json.load(sys.stdin)
    if "itinerary" in plan:
        f.verify(plan)
    print(json.dumps(exact(f, plan["options"])))
