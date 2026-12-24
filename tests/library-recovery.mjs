import assert from 'node:assert/strict';
import { mergeTrackLike, exactRecordingFile, preserveTombstonedLocal, writeActiveRow } from '../lib/library-recovery.js';
import { parseMusicLibrary, recoverMirrorHearts } from '../lib/music-sync.js';
const a={id:'AAAAAAAAAAA',title:'Same'},b={id:'BBBBBBBBBBB',title:'Same'};
const library=parseMusicLibrary({v:1,at:1,tracks:[a,b],songs:[a.id],liked:[b.id]});
assert.equal(library.songs.length,2);assert.equal(library.liked[0].id,'ym-'+b.id);
assert.equal(mergeTrackLike({liked:true,likeUpdatedAt:20},{liked:false,likeUpdatedAt:10}).liked,true);
assert.equal(mergeTrackLike({liked:false,likeUpdatedAt:20},{liked:true,likeUpdatedAt:10}).liked,false);
assert.equal(mergeTrackLike({liked:true,likeUpdatedAt:10},{liked:false,likeUpdatedAt:20}).liked,false);
const first=parseMusicLibrary({v:1,at:1,tracks:[a],songs:[a.id],liked:[]});
const recovered=recoverMirrorHearts(first,new Set(['ym-'+b.id]),{'ym-BBBBBBBBBBB':{id:'ym-'+b.id,vid:b.id,title:'Missing recording'}});
assert.equal(recovered.liked[0].title,'Missing recording');
assert.equal(recovered.songs.length,2);
assert.equal(recoverMirrorHearts(first,new Set(),{}).liked.length,0);
console.log('library recovery passed');

// Legacy same-title/artist/duration files are candidates, not verified playback sources.
const legacy={title:'Same',artist:'Artist',duration:300};
const recordingA={...legacy,vid:'AAAAAAAAAAA'}, recordingB={...legacy,vid:'BBBBBBBBBBB'};
const linked={...legacy,recordingVid:recordingA.vid};
assert.equal(exactRecordingFile(recordingA,[legacy]),null);
assert.equal(exactRecordingFile(recordingA,[legacy,linked]),linked);
assert.equal(exactRecordingFile(recordingB,[linked]),null);
assert.equal(exactRecordingFile(recordingA,[linked,{...linked}]),null);
assert.equal(exactRecordingFile(recordingA,[{...linked,duration:350}]),null);
assert.equal(exactRecordingFile(null,[linked]),null);
console.log('Exact recording checks passed');


const local={id:'fake-file',liked:true,local:true,cloud:true,downloaded:true,recordingVid:'AAAAAAAAAAA'};
const preserved=preserveTombstonedLocal(local);
assert.deepEqual(preserved,{...local,cloud:false,remoteRemoved:true});
assert.equal(local.cloud,true);
assert.equal(preserveTombstonedLocal(null),null);

// Mock only the Supabase query surface; all writes are synthetic.
function mockRow(state,{race=false}={}){
 const calls=[];
 const client={from(table){
  assert.equal(table,'tracks');
  let mode='read',filters={};
  const q={
   select(){return mode==='update'?Promise.resolve({data:race?[]:[{id:'fake-file'}]}):q;},
   eq(k,v){filters[k]=v;return q;},
   maybeSingle(){calls.push(['read',filters]);return Promise.resolve({data:state});},
   update(row){calls.push(['update',row,filters]);mode='update';return q;},
   insert(row){calls.push(['insert',row]);return Promise.resolve({error:null});}
  };return q;
 }};
 return {client,calls};
}
for(const state of [{deleted:true},{deleted:false},null]){
 const {client,calls}=mockRow(state);
 const args=[client,'tracks','synthetic-owner','fake-file',{liked:true},async()=>true];
 if(state?.deleted){await assert.rejects(writeActiveRow(...args),/removal/);assert.equal(calls.length,1);}
 else{
  assert.equal(await writeActiveRow(...args),true);
  assert.equal(calls[0][1].user_id,'synthetic-owner');
  assert.equal(calls[1][0],state?'update':'insert');
  if(state)assert.equal(calls[1][2].deleted,false);
 }
}
{
 const {client,calls}=mockRow({deleted:false},{race:true});
 await assert.rejects(writeActiveRow(client,'tracks','synthetic-owner','fake-file',{},async()=>true),/changed/);
 assert.equal(calls.length,2);
}
{
 const {client,calls}=mockRow({deleted:false});
 let n=0;
 await assert.rejects(writeActiveRow(client,'tracks','synthetic-owner','fake-file',{},async()=>++n===1),/Account changed/);
 assert.equal(calls.length,1);
}
console.log('Non-destructive tombstone and account-write checks passed');

{
 const {client,calls}=mockRow({deleted:false,data:{liked:true,likeUpdatedAt:20},updated_at:'2026-01-01T00:00:00Z'});
 await writeActiveRow(client,'tracks','synthetic-owner','fake-file',{liked:false,likeUpdatedAt:10},async()=>true);
 assert.equal(calls[1][1].data.liked,true);
 assert.equal(calls[1][2].updated_at,'2026-01-01T00:00:00Z');
}
console.log('Newer cloud hearts preserved on write');

// An authenticated account cannot inherit a different browser profile's library.
const {libraryOwnerAllows}=await import('../lib/library-recovery.js');
assert.equal(libraryOwnerAllows('owner-A','owner-A'),true);
assert.equal(libraryOwnerAllows('owner-A','owner-B'),false);
assert.equal(libraryOwnerAllows(null,'owner-A'),false);
assert.equal(libraryOwnerAllows(null,null),false);
const unavailable=parseMusicLibrary({v:1,at:0,tracks:[],songs:[],liked:[]});
const heartsOnly=recoverMirrorHearts(unavailable,new Set(['ym-'+b.id]),{'ym-BBBBBBBBBBB':{id:'ym-'+b.id,vid:b.id,title:'Saved heart',duration:202,explicit:true}});
assert.equal(heartsOnly.all.length,1);
assert.equal(heartsOnly.liked[0].duration,202);
assert.equal(heartsOnly.liked[0].explicit,true);
assert.equal(heartsOnly.liked[0].youtubeLiked,false);
assert.equal(heartsOnly.liked[0].phoneLiked,true);
const partial=parseMusicLibrary({v:1,at:1,tracks:[a],songs:[a.id],liked:[b.id]});
assert.ok(partial.skipped>0);
const {readFile}=await import('node:fs/promises');
const app=await readFile(new URL('../app.js',import.meta.url),'utf8');
assert.doesNotMatch(app,/removeAllReadings\(|cleanNarrationLeftovers\(|replaceOlderReading\(|removeIslamicBooks\(/);
assert.match(app,/acceptLibrarySession\(owner\)/);
assert.ok(/if\s*\(!await useCloudSession\(session\)\)/.test(app),'sign-in must go through the owner guard');
assert.ok(app.includes("'musicMirror:'+owner"),'cache must be account-bound');
console.log('Profile binding, missing-mirror hearts and non-pruning checks passed');

// Exercise the real write-once binding against a minimal IndexedDB transaction
// double. This contains synthetic identifiers, never account/library data.
const stored=new Map([['unrelated',['keep']]]);
let writes=0;
globalThis.indexedDB={open(){
 const request={result:{transaction(store,mode){
   assert.equal(store,'kv');assert.equal(mode,'readwrite');
   const tx={objectStore(){return {
    get(key){const req={result:stored.get(key)};queueMicrotask(()=>{req.onsuccess();tx.oncomplete();});return req;},
    put(value,key){writes++;stored.set(key,value);}
   };}};
   return tx;
 }}};
 queueMicrotask(()=>request.onsuccess());
 return request;
}};
const {claimLibraryOwner}=await import('../lib/store.js');
assert.equal(await claimLibraryOwner('owner-A'),true);
assert.equal(await claimLibraryOwner('owner-A'),true);
assert.equal(await claimLibraryOwner('owner-B'),false);
assert.equal(await claimLibraryOwner(''),false);
assert.equal(stored.get('libraryOwner'),'owner-A');
assert.deepEqual(stored.get('unrelated'),['keep']);
assert.equal(writes,1);
console.log('One-time profile binding preserves unrelated local records');
