"""Build the initial map from the December 2026 Winnipeg Transit PDDL feed."""
import csv
import io
import json
import sys
import zipfile
from pathlib import Path

z = zipfile.ZipFile(sys.argv[1])


def rows(name):
    return csv.DictReader(io.TextIOWrapper(z.open(name + '.txt'), encoding='utf-8-sig'))


def point(s, p):
    return [round(float(s[p + '_lat']), 5), round(float(s[p + '_lon']), 5)]


stops = {r['stop_id']: point(r, 'stop') for r in rows('stops')}
# One published geometry per line supplies context before tile responses arrive.
shapes = {'BLUE': '3393'}
for r in rows('trips'):
    if r['service_id'] == '1' and r['shape_id']:
        shapes.setdefault(r['route_id'], r['shape_id'])
paths = {i: [] for i in shapes.values()}
for r in rows('shapes'):
    if r['shape_id'] in paths:
        paths[r['shape_id']].append((int(r['shape_pt_sequence']), point(r, 'shape_pt')))
route = [stops[r['stop_id']] for r in rows('stop_times') if r['trip_id'] == '12']
assert route[0] == stops['20245'] and route[27] == stops['10641'] and route[-1] == stops['62004']
data = {'line': 'BLUE', 'stops': route, 'paths': [[s[1] for s in sorted(path)] for path in paths.values()]}
Path(__file__).with_name('preview.json').write_text(json.dumps(data, separators=(',', ':')))
