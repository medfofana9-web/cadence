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
