// Match track metadata only. Keep distinct artists, versions and non-Latin titles.
const clean = (s = '') => s.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
  .replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const titleOf = (s = '') => clean(s.replace(/\s*[(\[]\s*(?:official\s+)?(?:music video|audio|video|lyrics?|lyric video|visualizer|unreleased|mixtape|hq|hd)\s*[)\]]/gi, ''))
  .replace(/ (?:official (?:music )?(?:audio|video)|lyrics?|lyric video|visualizer)$/, '');

/** @typedef {{title:string,artists?:string,video_id?:string,duration?:string|null,explicit?:boolean}} Track */
/** @param {string} query @param {Track} row */
export function relevance(query, row) {
  const q = clean(query), artist = clean(row.artists), title = titleOf(row.title);
  if (!q || !title) return 0;
  const raw = clean(row.title);
  if (q === artist + ' ' + title || q === title + ' ' + artist) return 6;
  if (q === title || q === raw) return 5;
  const primary = clean(row.artists?.split(/,| feat\b/i)[0]);
  if (q === primary + ' ' + title || q === title + ' ' + primary) return 4;
  const stripped = title.startsWith(artist + ' ') ? title.slice(artist.length + 1) : title;
  if (q === stripped) return 4;
  const phrase = ' ' + q + ' ';
  if ((' ' + title + ' ').includes(phrase) || (' ' + artist + ' ' + title + ' ').includes(phrase)) return 3;
  if (title.split(' ').length > 1 && phrase.includes(' ' + title + ' ')) return 1;
  const words = new Set((artist + ' ' + raw).split(' '));
  return q.split(' ').every(w => words.has(w)) ? 2 : 0;
}

/** @template {Track} T @param {string} query @param {T[]} rows */
export function ranked(query, rows) {
  // A channel name can differ from the artist in an upload's "Artist - Title".
  // Only trust the split for a known artist or when the query confirms the credit.
  const artists = new Set(rows.map(row => clean(row.artists)));
  const ids = new Set();
  const seen = new Map();
  return rows.map(row => ({row, score: relevance(query, row)}))
    .sort((a,b) => b.score - a.score).map(hit => hit.row).filter(row => {
      if (row.video_id && ids.has(row.video_id)) return false;
      if (row.video_id) ids.add(row.video_id);
      let artist = clean(row.artists).replace(/ topic$/, '');
      let title = titleOf(row.title);
      const parts = row.title?.split(/\s+[-–—]\s+/);
      if (parts?.length === 2 && (artists.has(clean(parts[0])) ||
          clean(query) === title || clean(query) === titleOf(parts[1]))) {
        artist = clean(parts[0]);
        title = titleOf(parts[1]);
      }
      if (!artist || !title) return true;
      if (title.startsWith(artist + ' ')) title = title.slice(artist.length + 1);
      const key = artist + '|' + title + '|' + !!row.explicit;
      const duration = (row.duration || '').split(':').reduce((n,p) => n * 60 + Number(p), 0);
      /** @type {number[]} */
      const lengths = seen.get(key) || [];
      if (lengths.some(n => !n || !duration || Math.abs(n - duration) <= 8)) return false;
      lengths.push(duration);
      seen.set(key, lengths);
      return true;
    });
}
