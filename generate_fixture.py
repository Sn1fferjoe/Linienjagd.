from zipfile import ZipFile, ZIP_DEFLATED
from pathlib import Path

out = Path(__file__).with_name('mini-transit-fixture.zip')
files = {
    'agency.txt': 'agency_id,agency_name,agency_url,agency_timezone\nAG,Test Transit,https://example.invalid,America/Winnipeg\n',
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,location_type\nA,Start Plaza,49.9000,-97.1500,0\nB,"Central, East",49.9010,-97.1500,0\nC,Park,49.9020,-97.1500,0\nD,End Terminal,49.9030,-97.1500,0\n',
    'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,AG,1,Test Route One,3\nR2,AG,2,Test Route Two,3\nR3,AG,3,Test Route Three,3\n',
    'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,1,1,20261220,20270105\n',
    'calendar_dates.txt': 'service_id,date,exception_type\nWK,20261226,2\nWK,20261227,1\n',
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\nR1,WK,T1,Central,0,S1\nR2,WK,T2,Park,0,S2\nR3,WK,T3,Terminal,0,S3\n',
    'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\nT1,06:00:00,06:00:00,A,1,0,0\nT1,06:10:00,06:10:00,B,2,0,0\nT2,06:13:00,06:13:00,B,1,0,0\nT2,06:23:00,06:23:00,C,2,0,0\nT3,24:26:00,24:26:00,C,1,0,0\nT3,24:36:00,24:36:00,D,2,0,0\n',
    'frequencies.txt': 'trip_id,start_time,end_time,headway_secs,exact_times\nT2,06:13:00,06:33:00,600,0\n',
    'transfers.txt': 'from_stop_id,to_stop_id,transfer_type,min_transfer_time\nB,B,2,180\n',
    'pathways.txt': 'pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional,length,traversal_time\nP1,B,C,1,1,120,100\n',
    'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nS1,49.9,-97.15,1\nS1,49.901,-97.15,2\nS2,49.901,-97.15,1\nS2,49.902,-97.15,2\nS3,49.902,-97.15,1\nS3,49.903,-97.15,2\n',
    'feed_info.txt': 'feed_publisher_name,feed_publisher_url,feed_lang,feed_version,feed_start_date,feed_end_date\nTest Transit,https://example.invalid,en,fixture-1,20261220,20270105\n',
}
with ZipFile(out, 'w', ZIP_DEFLATED) as z:
    for name, body in files.items():
        z.writestr(name, body)
print(out)
