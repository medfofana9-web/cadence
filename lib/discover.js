// Group catalog editions for browsing while keeping every original release ID.
const editionSuffix = /(?:\s*[([{]\s*|\s*[:–—-]\s*|\s+)(?:\d+\s*(?:st|nd|rd|th)\s+anniversary(?: edition)?|deluxe(?: edition| version)?|expanded(?: edition)?|bonus tracks?(?: edition)?|standard edition|anniversary edition)(?:\s*[)\]}])?$/i;
const catalogKey = value => String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function releaseTitle(title) {
  let base = title || '';
  while (editionSuffix.test(base)) base = base.replace(editionSuffix, '').trim();
  return base || title;
}

export function groupReleases(releases) {
  const families = new Map();
  for (const release of releases) {
    const title = releaseTitle(release.title);
    const key = [release.artistId || catalogKey(release.artist), catalogKey(title), release.type || 'album'].join('\u0001');
    if (!families.has(key)) families.set(key, { title, versions: [] });
    const family = families.get(key);
    if (!family.versions.some(r => String(r.id) === String(release.id))) family.versions.push(release);
  }
  return [...families.values()].map(({ title, versions }) => {
    const primary = versions.find(r => catalogKey(r.title) === catalogKey(title)) || versions[0];
    return { ...primary, title, versions };
  });
}

export function distinctRecommendations(tracks, seen = new Set()) {
  return tracks.filter(track => {
    const title = catalogKey((track.title || '').replace(/\s*\((?:bonus track|album version|deluxe edition)\)\s*$/i, ''));
    const artist = catalogKey(track.artist);
    const key = title && artist ? title + '\u0001' + artist : 'id:' + track.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function createDetailCache({ read, write, fetchDetail, online, notify, now = Date.now, limit = 32, maxAge = 864e5 }) {
  const entries = new Map();
  let ready;
  const restore = () => (ready ||= Promise.resolve().then(read).then(saved => {
    for (const [key, entry] of saved || []) {
      if (!entries.has(key)) entries.set(key, { status: 'cached', ...entry });
      else if (!entries.get(key).data) Object.assign(entries.get(key), entry);
    }
  }).catch(() => {}));
  function get(key, { retry = false } = {}) {
    let entry = entries.get(key);
    if (!entry) { entry = { status: 'loading' }; entries.set(key, entry); }
    if (entry.pending || (!retry && ['ready', 'error'].includes(entry.status))) return entry;
    entry.status = 'loading';
    entry.pending = (async () => {
      await restore();
      if (entry.data) notify(key);
      if (entry.data && !retry && now() - entry.at < maxAge) { entry.status = 'ready'; return; }
      if (!online()) { entry.status = 'error'; return; }
      try {
        const data = await fetchDetail(key);
        if (!data) { entry.status = 'error'; return; }
        Object.assign(entry, { data, at: now(), status: 'ready' });
        const saved = [...entries].filter(([, item]) => item.data).sort((a, b) => b[1].at - a[1].at).slice(0, limit)
          .map(([id, item]) => [id, { data: item.data, at: item.at }]);
        for (const [id, item] of entries) if (!item.pending && id !== key && !saved.some(([kept]) => kept === id)) entries.delete(id);
        Promise.resolve(write(saved)).catch(() => {});
      } catch { entry.status = 'error'; }
    })().finally(() => { entry.pending = null; notify(key); });
    return entry;
  }
  return { get };
}
