import assert from 'node:assert/strict';
import { videoLink, appleLink } from '../lib/catalog.js';
const id = 'dQw4w9WgXcQ';
for (const prefix of ['https://youtu.be/', 'https://music.youtube.com/watch?v=', 'https://www.youtube.com/shorts/', 'https://m.youtube.com/live/']) {
  assert.deepEqual(videoLink(prefix + id), {id, seconds:0});
}
for (const time of ['t=4m04s','t=244','start=244']) {
  assert.deepEqual(videoLink('https://youtu.be/' + id + '?' + time), {id, seconds:244});
}
for (const prefix of ['https://notyoutu.be/', 'javascript:', 'https://youtu.be@evil.test/', 'https://youtube.com.evil.test/watch?v=', 'https://youtu.be/tooLong']) {
  assert.equal(videoLink(prefix + id), null);
}
const song = 'https://music.apple.com/us/album/title/12?i=42';
assert.equal(appleLink(song + '&tracking=123'), song);
assert.equal(appleLink(song.replace('music.', 'music.fake.')), '');
assert.equal(appleLink('https://music.apple.com/redirect?url=x'), '');
assert.equal(appleLink('javascript:alert(1)'), '');
console.log('Catalog links passed');

import { musicHandoff } from '../lib/catalog.js';
import bridge from '../desktop/handoff.cjs';
const playlist = 'https://open.spotify.com/playlist/0123456789abcdefghijAB';
assert.equal(musicHandoff(playlist + '?si=private'), playlist);
assert.equal(musicHandoff(playlist.replace('open.', 'untrusted.')), '');
const video = musicHandoff('https://youtu.be/' + id + '?t=4m04s&si=private');
assert.equal(video, 'https://www.youtube.com/watch?v=' + id + '&t=244s');
for (const link of [playlist, video]) {
  let called = false;
  assert.equal(await bridge.openFofDesktop(link, (file, args, opts, done) => {
    called = true;
    assert.equal(file, '/usr/bin/open');
    assert.deepEqual(args, ['-n', '-b', 'com.medfofana.fofmusic.desktop', '--args', link]);
    done(null);
  }), true);
  assert.ok(called);
}
for (const unsafe of [null, '--args', 'file:///etc', playlist + '?si=private', video + ';echo']) {
  assert.equal(await bridge.openFofDesktop(unsafe, () => assert.fail('unexpected launch')), false);
}
console.log('FOF Music Desktop handoff passed');
