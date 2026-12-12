// FOF Music Desktop desktop accepts one media URL as a launch argument. Never send a
// search history, account credentials, filesystem paths or arbitrary flags.
const { execFile } = require('node:child_process');
function openFofDesktop(url, run = execFile) {
  const youtube = /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}&t=\d{1,16}s$/;
  const spotify = /^https:\/\/open\.spotify\.com\/(track|album|artist|playlist)\/[A-Za-z0-9]{22}$/;
  if (typeof url !== 'string' || !(youtube.test(url) || spotify.test(url))) return Promise.resolve(false);
  return new Promise(resolve => {
    run('/usr/bin/open', ['-n', '-b', 'com.medfofana.fofmusic.desktop', '--args', url],
      { timeout: 8000 }, error => resolve(!error));
  });
}
module.exports = { openFofDesktop };
