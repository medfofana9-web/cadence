// Only construct player URLs from known providers and validated IDs.
export function videoLink(text) {
  let url;
  try { url = new URL(text.trim()); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null;
  let id;
  if (url.hostname === 'youtu.be') id = url.pathname.slice(1);
  else if (['www.youtube.com','youtube.com','music.youtube.com','m.youtube.com'].includes(url.hostname)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else id = url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)$/)?.[1];
  }
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const value = url.searchParams.get('t') || url.searchParams.get('start') || '';
  const units = value.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  const seconds = units ? (+units[1] || 0)*3600 + (+units[2] || 0)*60 + (+units[3] || 0)
    : /^\d+$/.test(value) ? Number(value) : 0;
  return { id, seconds: Number.isSafeInteger(seconds) ? seconds : 0 };
}

export function appleLink(input) {
  try {
    const url = new URL(input);
    if (url.origin !== 'https://music.apple.com' || url.username || url.password ||
        !/^\/[a-z]{2}\/(album|song)\/(?:[^/]+\/)?\d+$/.test(url.pathname)) return '';
    const track = url.searchParams.get('i');
    return url.origin + url.pathname + (/^\d+$/.test(track) ? '?i=' + track : '');
  } catch { return ''; }
}

// Only forward the item identifier. Spotify share tokens stay on this device.
export function musicHandoff(input) {
  const video = videoLink(input);
  if (video) return `https://www.youtube.com/watch?v=${video.id}&t=${video.seconds}s`;
  try {
    const url = new URL(input);
    if (url.origin !== 'https://open.spotify.com' || url.username || url.password) return '';
    const path = url.pathname.match(/^\/(?:intl-[a-z]+\/)?((?:track|artist|playlist|album)\/[A-Za-z0-9]{22})\/?$/);
    return path ? url.origin + '/' + path[1] : '';
  } catch { return ''; }
}
