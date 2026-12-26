/* Minimal GTFS-Realtime protobuf decoder for TripUpdates, VehiclePositions and ServiceAlerts. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LinienjagdRealtime = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';
  function readVarint(bytes,state) {
    let value=0n,shift=0n;
    while(state.offset<bytes.length) {
      const b=BigInt(bytes[state.offset++]);
      value|=(b&127n)<<shift;
      if(!(b&128n))return value;
      shift+=7n;
      if(shift>70n)throw new Error('Ungültiger Protobuf-Varint.');
    }
    throw new Error('Abgeschnittener Protobuf-Varint.');
  }
  function fields(bytes) {
    const state={offset:0},out=[];
    while(state.offset<bytes.length) {
      const key=Number(readVarint(bytes,state)),field=key>>>3,wire=key&7;
      if(!field)throw new Error('Ungültiges Protobuf-Feld.');
      let value;
      if(wire===0)value=readVarint(bytes,state);
      else if(wire===1) {
        if(state.offset+8>bytes.length)throw new Error('Abgeschnittenes Protobuf-Feld.');
        value=bytes.subarray(state.offset,state.offset+8);state.offset+=8;
      } else if(wire===2) {
        const len=Number(readVarint(bytes,state));
        if(state.offset+len>bytes.length)throw new Error('Abgeschnittenes Protobuf-Feld.');
        value=bytes.subarray(state.offset,state.offset+len);state.offset+=len;
      } else if(wire===5) {
        if(state.offset+4>bytes.length)throw new Error('Abgeschnittenes Protobuf-Feld.');
        value=bytes.subarray(state.offset,state.offset+4);state.offset+=4;
      } else throw new Error('Nicht unterstützter Protobuf-Wire-Type '+wire+'.');
      out.push({field,wire,value});
    }
    return out;
  }
  const first=(list,n)=>list.find(x=>x.field===n)?.value;
  const all=(list,n)=>list.filter(x=>x.field===n).map(x=>x.value);
  const num=v=>v==null?null:Number(v);
  const int32=v=>{
    if(v==null)return null;
    let n=BigInt(v)&0xffffffffn;
    if(n>=0x80000000n)n-=0x100000000n;
    return Number(n);
  };
  const text=v=>v?new TextDecoder().decode(v):'';
  const float32=v=>v?new DataView(v.buffer,v.byteOffset,4).getFloat32(0,true):null;
  function decodeEvent(bytes) {
    const f=fields(bytes);
    return {delay:int32(first(f,1)),time:num(first(f,2)),uncertainty:num(first(f,3))};
  }
  function decodeTripDescriptor(bytes) {
    const f=fields(bytes);
    return {trip_id:text(first(f,1)),start_time:text(first(f,2)),start_date:text(first(f,3)),
      schedule_relationship:num(first(f,4))??0,route_id:text(first(f,5)),direction_id:num(first(f,6))};
  }
  function decodeStopUpdate(bytes) {
    const f=fields(bytes),arrival=first(f,2),departure=first(f,3);
    return {stop_sequence:num(first(f,1))??0,arrival:arrival?decodeEvent(arrival):null,
      departure:departure?decodeEvent(departure):null,stop_id:text(first(f,4)),
      schedule_relationship:num(first(f,5))??0};
  }
  function decodeTranslation(bytes) { return text(first(fields(bytes),1)); }
  function decodeTranslated(bytes) { return all(fields(bytes),1).map(decodeTranslation).filter(Boolean).join(' / '); }
  function decodeTripUpdate(bytes) {
    const f=fields(bytes),trip=first(f,1);
    return {trip:trip?decodeTripDescriptor(trip):{},stop_time_update:all(f,2).map(decodeStopUpdate),delay:int32(first(f,5))};
  }
  function decodePosition(bytes) {
    const f=fields(bytes);
    return {latitude:float32(first(f,1)),longitude:float32(first(f,2)),bearing:float32(first(f,3)),
      odometer:first(f,4)?new DataView(first(f,4).buffer,first(f,4).byteOffset,8).getFloat64(0,true):null,
      speed:float32(first(f,5))};
  }
  function decodeVehicleDescriptor(bytes) {
    const f=fields(bytes);
    return {id:text(first(f,1)),label:text(first(f,2)),license_plate:text(first(f,3))};
  }
  function decodeVehiclePosition(bytes) {
    const f=fields(bytes),trip=first(f,1),position=first(f,2),vehicle=first(f,8);
    return {trip:trip?decodeTripDescriptor(trip):{},position:position?decodePosition(position):null,
      current_stop_sequence:num(first(f,3)),current_status:num(first(f,4)),timestamp:num(first(f,5)),
      stop_id:text(first(f,7)),vehicle:vehicle?decodeVehicleDescriptor(vehicle):{}};
  }
  function decodeEntity(bytes) {
    const f=fields(bytes),tripUpdate=first(f,3),vehicle=first(f,4),alert=first(f,5);
    return {id:text(first(f,1)),is_deleted:!!num(first(f,2)),
      trip_update:tripUpdate?decodeTripUpdate(tripUpdate):null,
      vehicle:vehicle?decodeVehiclePosition(vehicle):null,
      alert:alert?decodeAlert(alert):null};
  }
  function decodeAlert(bytes) {
    const f=fields(bytes),header=first(f,10),description=first(f,11),url=first(f,12);
    const informed=all(f,5).map(raw=>{
      const x=fields(raw),trip=first(x,4);
      return {agency_id:text(first(x,1)),route_id:text(first(x,2)),route_type:num(first(x,3)),
        trip:trip?decodeTripDescriptor(trip):null,stop_id:text(first(x,5)),direction_id:num(first(x,6))};
    });
    const periods=all(f,1).map(raw=>{const x=fields(raw);return {start:num(first(x,1)),end:num(first(x,2))};});
    return {active_period:periods,informed_entity:informed,cause:num(first(f,6)),effect:num(first(f,7)),
      url:url?decodeTranslated(url):'',header_text:header?decodeTranslated(header):'',description_text:description?decodeTranslated(description):''};
  }
  function decodeFeed(input) {
    const bytes=input instanceof Uint8Array?input:new Uint8Array(input),f=fields(bytes),headerBytes=first(f,1);
    const header=headerBytes?fields(headerBytes):[];
    return {header:{version:text(first(header,1)),incrementality:num(first(header,2))??0,timestamp:num(first(header,3))},
      entity:all(f,2).map(decodeEntity)};
  }
  return {decodeFeed};
});
