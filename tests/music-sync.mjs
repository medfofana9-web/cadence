import assert from 'node:assert/strict';
import {parseMusicLibrary} from '../lib/music-sync.js';
const id='a12345678_-', bad='not valid';
const snapshot=parseMusicLibrary({v:1,at:1234,
 tracks:[{id,title:'Song',duration:'3:22',art:'https://ytimg.com.evil.test/x',url:'https://example.org'}, {id},{id:bad}],
 songs:[id,bad],liked:[id],history:[id,id],playlists:[{title:'Mix',ids:[bad,id]}]});
assert.equal(snapshot.songs.length,1);
assert.equal(snapshot.all.length,1);
const [song]=snapshot.songs;
assert.equal(song.duration,202);
assert.equal(song.url,undefined);
assert.equal(song.liked,true);
assert.equal(song.art,'https://i.ytimg.com/vi/'+id+'/hqdefault.jpg');
assert.deepEqual(snapshot.playlists[0].tracks,[song]);
assert.deepEqual(snapshot.history,[song,song]);
assert.throws(()=>parseMusicLibrary({v:2}));
console.log('Music snapshots passed');
const id2='a12345678_A', id3='a12345678_B', id4='a12345678_C', id5='a12345678_D';
const mixed=parseMusicLibrary({v:1,at:1234,tracks:[
 {id,title:'Liked',artist:'Artist'}, {id:id2,title:'Saved',artist:'Artist'},
 {id:id3,title:'Sun-Dial',artist:'Nova Reyes'}, {id:id4,title:'History only'}, {id:id5,title:'Recommendation only'}
],songs:[id2],liked:[id],playlists:[{title:'Mix',ids:[id3,id2]},{title:'Other',ids:[id3]}],history:[id4],shelves:[{title:'Mix',ids:[id5]}]});
assert.deepEqual(mixed.songs.map(t=>t.vid),[id2,id,id3]);
assert.equal(mixed.songs.find(t=>t.vid===id3).liked,undefined);
mixed.liked=[];
assert.deepEqual(mixed.songs.map(t=>t.vid),[id2,id3],'unliking does not remove playlist tracks');
import {librarySongs,filterLibrarySongs} from '../lib/library-songs.js';
assert.equal(filterLibrarySongs(mixed.songs,'SUN DIAL NOVA').length,1);
assert.equal(filterLibrarySongs(mixed.songs,'sundial')[0].vid,id3);
assert.equal(filterLibrarySongs(mixed.songs,'History only').length,0);
assert.equal(librarySongs([{id:'local',title:'Sun-Dial',artist:'Nova Reyes'}],mixed.songs).filter(t=>t.title==='Sun-Dial').length,1);
console.log('Playlist-only sync, dedupe, search and unliking checks passed');
