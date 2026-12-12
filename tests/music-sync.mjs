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
