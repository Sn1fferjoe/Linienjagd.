"""Independent, strict replay of the December Winnipeg same-stop challenge export.

Use the production ZIP and an exported JSON journey. No JS imports or computed
search labels enter this check. This check is specific to fixed Winnipeg service.
"""
import csv
from datetime import date, timedelta
import io
import json
import sys
from zipfile import ZipFile

if not __debug__:
    raise RuntimeError('Run with Python assertions enabled')
archive = ZipFile(sys.argv[1])
with open(sys.argv[2], encoding='utf-8') as source:
    plan = json.load(source)
options, result = plan['options'], plan['itinerary']
start_date = date.fromisoformat(options['date'])
assert start_date == date(2026, 12, 29) and options['from'] == '20245'
assert not options['estimate'] and options['buffer'] == 180


def rows(name):
    with archive.open(name + '.txt') as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'))


def seconds(t):
    h, m, s = map(int, t.split(':'))
    return h * 3600 + m * 60 + s


def active(service_day):
    k = service_day.strftime('%Y%m%d')
    weekday = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'][service_day.weekday()]
    ids = {s['service_id'] for s in rows('calendar') if s['start_date'] <= k <= s['end_date'] and s[weekday] == '1'}
    for change in rows('calendar_dates'):
        if change['date'] == k:
            (ids.add if change['exception_type'] == '1' else ids.discard)(change['service_id'])
    return ids


trips = {x['trip_id']: x for x in rows('trips')}
served = active(start_date)
on_request = {str(i) for i in range(101, 113)}
eligible = {t['route_id'] for t in trips.values() if t['service_id'] in served} - on_request
stops = {s['stop_id'] for s in rows('stops')}
events = {r['trip']: {} for r in result['rides']}
for row in rows('stop_times'):
    if row['trip_id'] in events:
        events[row['trip_id']][int(row['stop_sequence'])] = row
at, ready, covered = options['from'], options['start'], set()
for n, r in enumerate(result['rides']):
    trip = trips[r['trip']]
    d = date.fromisoformat(r['serviceDate'])
    assert trip['service_id'] in active(d)
    assert trip['route_id'] == r['route'] and r['route'] in eligible
    first, last = r['sequence']
    sequence = events[r['trip']]
    a, b = sequence[first], sequence[last]
    assert first < last and a['stop_id'] != b['stop_id']
    assert a['stop_id'] == r['from']['id'] == at and b['stop_id'] == r['to']['id']
    assert a.get('pickup_type', '') in ('', '0') and b.get('drop_off_type', '') in ('', '0')
    path = [sequence[i]['stop_id'] for i in sorted(sequence) if first <= i <= last]
    assert path == [s['id'] for s in r['stops']] and set(path) <= stops
    offset = (d - start_date) // timedelta(days=1) * 86400
    assert seconds(a['departure_time']) + offset == r['dep'] >= ready
    assert seconds(b['arrival_time']) + offset == r['arr'] >= r['dep']
    assert r['arr'] <= options['start'] + options['duration'] and not r['walk']
    ready, at = r['arr'] + 180, b['stop_id']
    covered.add(r['route'])
    assert len(covered) == r['coverage']
assert options['required'] == [] or set(options['required']) <= covered
assert len(covered) == result['coverage'] and len(eligible) == result['total'] == 72
assert eligible - covered == set(result['missing'])
print('Checked', len(result['rides']), 'rides against the ZIP, covering', len(covered), 'of', len(eligible))
