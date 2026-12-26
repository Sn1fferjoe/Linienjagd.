import assert from 'node:assert/strict';
import realtime from '../linienjagd-realtime.js';
const {decodeFeed}=realtime;

const v = n => {
  let x=BigInt(n), out=[];
  if(x<0) x=(1n<<64n)+x;
  while(x>127n){out.push(Number((x&127n)|128n));x>>=7n;}
  out.push(Number(x));return Buffer.from(out);
};
const tag=(field,wire)=>v((field<<3)|wire);
const vi=(field,n)=>Buffer.concat([tag(field,0),v(n)]);
const ld=(field,b)=>Buffer.concat([tag(field,2),v(b.length),b]);
const str=(field,s)=>ld(field,Buffer.from(s));
const f32=(field,n)=>{const b=Buffer.alloc(4);b.writeFloatLE(n);return Buffer.concat([tag(field,5),b]);};
const join=(...items)=>Buffer.concat(items);

const descriptor=str(1,'TRIP-1');
const stopEvent=vi(2,1800000100);
const stopUpdate=join(vi(1,2),ld(3,stopEvent),str(4,'STOP-B'));
const tripUpdate=join(ld(1,descriptor),ld(2,stopUpdate),vi(5,-30));
const position=join(f32(1,49.8951),f32(2,-97.1384),f32(3,90),f32(5,8.5));
const vehicleDesc=join(str(1,'BUS-42'),str(2,'42'));
const vehiclePosition=join(ld(1,descriptor),ld(2,position),vi(3,4),vi(4,0),vi(5,1800000000),str(7,'STOP-B'),ld(8,vehicleDesc));
const translation=ld(1,str(1,'Service disruption'));
const informed=join(str(2,'R2'));
const period=join(vi(1,1700000000),vi(2,1900000000));
const alert=join(ld(1,period),ld(5,informed),vi(7,1),ld(10,translation));
const entity1=join(str(1,'trip-entity'),ld(3,tripUpdate));
const entity2=join(str(1,'vehicle-entity'),ld(4,vehiclePosition));
const entity3=join(str(1,'alert-entity'),ld(5,alert));
const header=join(str(1,'2.0'),vi(3,1800000000));
const feed=join(ld(1,header),ld(2,entity1),ld(2,entity2),ld(2,entity3));
const decoded=decodeFeed(feed);
assert.equal(decoded.header.timestamp,1800000000);
assert.equal(decoded.entity.length,3);
assert.equal(decoded.entity[0].trip_update.trip.trip_id,'TRIP-1');
assert.equal(decoded.entity[0].trip_update.delay,-30);
assert.equal(decoded.entity[0].trip_update.stop_time_update[0].departure.time,1800000100);
assert.equal(decoded.entity[1].vehicle.vehicle.id,'BUS-42');
assert.ok(Math.abs(decoded.entity[1].vehicle.position.latitude-49.8951)<0.00001);
assert.ok(Math.abs(decoded.entity[1].vehicle.position.longitude+97.1384)<0.00001);
assert.equal(decoded.entity[2].alert.header_text,'Service disruption');
assert.equal(decoded.entity[2].alert.effect,1);
assert.equal(decoded.entity[2].alert.informed_entity[0].route_id,'R2');
assert.equal(decoded.entity[2].alert.active_period[0].start,1700000000);
console.log('GTFS-RT DECODER TEST PASSED',JSON.stringify({entities:decoded.entity.length,tripDelay:decoded.entity[0].trip_update.delay,vehicle:decoded.entity[1].vehicle.vehicle.id,lat:decoded.entity[1].vehicle.position.latitude,alert:decoded.entity[2].alert.header_text,effect:decoded.entity[2].alert.effect,route:decoded.entity[2].alert.informed_entity[0].route_id}));
