import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';
import { TextDecoder, TextEncoder } from 'node:util';
import JSZip from '../linienjagd-vendor/jszip.min.js';

const messages=[];
const self={postMessage(message){messages.push(message);}};
const context={
  self, JSZip, performance, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer,
  setTimeout, clearTimeout, console, Date, Intl, Math, Map, Set, Object, Number,
  String, Array, RegExp, Error, Promise, JSON, BigInt,
  importScripts(){ /* JSZip is injected from the local vendor bundle. */ }
};
vm.createContext(context);
const workerSource=await readFile(new URL('../linienjagd-worker.js',import.meta.url),'utf8');
vm.runInContext(workerSource,context,{filename:'linienjagd-worker.js'});
const fixture=await readFile(new URL('./mini-transit-fixture.zip',import.meta.url));
const buffer=fixture.buffer.slice(fixture.byteOffset,fixture.byteOffset+fixture.byteLength);
await self.onmessage({data:{type:'load',buffer,options:{date:'2026-12-25'}}});
const loaded=messages.find(x=>x.type==='loaded');
if(!loaded)throw new Error('Worker did not produce a loaded message: '+JSON.stringify(messages.at(-1)));
console.log('IMPORT',JSON.stringify({stops:loaded.meta.stopCount,lines:loaded.meta.lineCount,trips:loaded.meta.importedTrips,connections:loaded.meta.connections,shapes:loaded.meta.shapePoints,importMs:loaded.meta.importMs,version:loaded.meta.feedVersion}));
if(loaded.meta.stopCount!==4||loaded.meta.lineCount!==3||loaded.meta.importedTrips!==3)throw new Error('Unexpected import counts.');
await self.onmessage({data:{type:'search',options:{date:'2026-12-25',startName:'Start Plaza',startSeconds:6*3600,endSeconds:25*3600,bufferSeconds:180,walkSpeed:4,maxWalk:400,searchMs:1500,beamWidth:14,includeRail:false,excluded:[],realtime:null}}});
const resultMessage=messages.filter(x=>x.type==='result').at(-1);
if(!resultMessage)throw new Error('Worker did not produce a result: '+JSON.stringify(messages.slice(-3)));
const r=resultMessage.result;
console.log('SEARCH',JSON.stringify({coverage:r.coverage,target:r.targetCount,complete:r.complete,rides:r.rides.map(x=>({line:x.line,dep:x.departure,arr:x.arrival,approx:x.approximate})),valid:r.validation.valid,errors:r.validation.errors,warnings:r.validation.warnings,iterations:r.iterations,elapsedMs:r.elapsedMs,scannedConnections:r.scannedConnections}));
if(r.coverage!==3||!r.complete)throw new Error('Expected all three fixture lines to be covered.');
if(!r.validation.valid)throw new Error('Validator rejected the fixture route.');
if(!r.rides.some(x=>x.departure>=24*3600))throw new Error('After-midnight GTFS times were not preserved.');
if(!r.rides.some(x=>x.approximate))throw new Error('Frequency approximation was not marked.');
if(r.endStopIndex!==3)throw new Error('Expected route to finish at the terminal stop.');

// Optional destination is enforced in the search state selection.
messages.length=0;
await self.onmessage({data:{type:'search',options:{date:'2026-12-25',startName:'Start Plaza',endName:'End Terminal',startSeconds:6*3600,endSeconds:25*3600,bufferSeconds:180,walkSpeed:4,maxWalk:400,searchMs:1200,beamWidth:14,includeRail:false,excluded:[],realtime:null}}});
const destinationResult=messages.filter(x=>x.type==='result').at(-1)?.result;
if(!destinationResult||destinationResult.endStopIndex!==3||!destinationResult.validation.valid)throw new Error('Destination-constrained route failed.');
console.log('DESTINATION_TEST',JSON.stringify({endStopIndex:destinationResult.endStopIndex,valid:destinationResult.validation.valid}));

// A fresh NO_SERVICE alert for a route removes that route from the usable graph.
messages.length=0;
await self.onmessage({data:{type:'search',options:{date:'2026-12-25',startName:'Start Plaza',startSeconds:6*3600,endSeconds:25*3600,bufferSeconds:180,walkSpeed:4,maxWalk:400,searchMs:1200,beamWidth:14,includeRail:false,excluded:[],realtime:{stale:false,tripUpdatesStale:false,alertsStale:false,serviceAlerts:[{effect:1,informedEntity:[{route_id:'R2'}],activePeriods:[]}]}}}});
const alertResult=messages.filter(x=>x.type==='result').at(-1)?.result;
if(!alertResult||alertResult.rides.some(x=>x.routeId==='R2'))throw new Error('NO_SERVICE alert did not suppress the affected route.');
console.log('SERVICE_ALERT_TEST',JSON.stringify({coverage:alertResult.coverage,remainingRoutes:alertResult.rides.map(x=>x.routeId)}));

// Calendar exception: service is removed on 2026-12-26.
messages.length=0;
await self.onmessage({data:{type:'rebuild',options:{date:'2026-12-26'}}});
const removed=messages.find(x=>x.type==='error');
if(!removed)throw new Error('Expected service exception date to remove all service.');
console.log('CALENDAR_EXCEPTION',removed.message);
console.log('SMOKE TEST PASSED');
