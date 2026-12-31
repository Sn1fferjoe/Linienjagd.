"""Compile the Berlin pilot locally. python berlin.py vbb.zip"""
import csv,datetime as dt,io,json,sys,zipfile,base64,gzip
from collections import defaultdict
from pathlib import Path

archive=zipfile.ZipFile(sys.argv[1])
def read(name):
    return csv.DictReader(io.TextIOWrapper(archive.open(name+'.txt'),encoding='utf-8-sig',newline=''))
def sec(s):
    h,m,s=map(int,s.split(':'))
    return 3600*h+60*m+s
modes={'100':'700','U2':'400','U5':'400','M4':'900','S7':'109'}
lines={r['route_id']:r['route_short_name'] for r in read('routes') if modes.get(r['route_short_name'])==r['route_type']}
trips={t['trip_id']:(lines[t['route_id']],t['service_id']) for t in read('trips') if t['route_id'] in lines}
start=dt.date(2026,12,23)
days=[start+dt.timedelta(i) for i in range(109)]
exceptions={}
services={s for _,s in trips.values()}
for r in read('calendar_dates'):
    if r['service_id'] in services: exceptions[r['service_id'],r['date']]=r['exception_type']=='1'
active={}
for r in read('calendar'):
    s=r['service_id']
    if s not in services:continue
    active[s]=''.join('1' if exceptions.get((s,d),r['start_date']<=d<=r['end_date'] and r[day.strftime('%A').lower()]=='1') else '0' for day in days for d in [day.strftime('%Y%m%d')])
stops={}
names={r['stop_id']:r['stop_name'] for r in read('stops')}
events=defaultdict(list)
for t in read('stop_times'):
    k=t['trip_id']
    if k not in trips or '1' not in active.get(trips[k][1],''):continue
    i=stops.setdefault(t['stop_id'],len(stops))
    events[k].append((int(t['stop_sequence']),i,sec(t['arrival_time']),sec(t['departure_time']),int(t['pickup_type'] or 0),int(t['drop_off_type'] or 0)))
patterns=defaultdict(list)
for k,ev in events.items():
    ev.sort()
    start_time=ev[0][2]
    line,s=trips[k]
    pat=tuple((i,a-start_time,b-start_time,p,d) for _,i,a,b,p,d in ev)
    patterns[line,active[s],pat].append(start_time)
links=[]
for r in read('transfers'):
    a,b=r['from_stop_id'],r['to_stop_id']
    if a in stops and b in stops and r['transfer_type']=='2' and not any(r[key] for key in ('from_route_id','to_route_id','from_trip_id','to_trip_id')):
        links.append([stops[a],stops[b],int(r['min_transfer_time'])])
assert set(l for l,s,pat in patterns)==set(modes) and links
data=dict(first=str(start),last=str(days[-1]),names=[names[i] for i in stops],links=links,patterns=[[l,s,p,sorted(times)] for (l,s,p),times in patterns.items()])
print(len(events),len(patterns),len(stops),len(links),days[-1])
Path('public/berlin.b64').write_bytes(base64.b64encode(gzip.compress(json.dumps(data,separators=(',',':'),ensure_ascii=False).encode(),mtime=0)))
