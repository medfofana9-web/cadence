import assert from 'node:assert/strict';
import { mergeTrackLike, exactRecordingFile } from '../lib/library-recovery.js';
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
