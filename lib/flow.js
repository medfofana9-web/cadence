const normalize = value => String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const trackKey = t => normalize(t.title) + '\u0001' + normalize(t.artist);

export const FLOW_STYLES = {
  mix: 'Mix it up',
  afrobeats: 'Afrobeats',
  hiphop: 'Hip-Hop & R&B',
};

export function mergeFlowFeedback(local = {}, remote = {}) {
  const merged = { ...remote };
  for (const [id, item] of Object.entries(local)) {
    if (!merged[id] || item.at >= merged[id].at) merged[id] = item;
  }
  return merged;
}

export function selectFlow(tracks, {
  limit, style = 'mix', feedback = {}, recent = [], exclude = [], previous,
  artistOf = t => t.artist, score = () => 0, fit = () => 0, random = Math.random,
}) {
  const excludes = new Set([...exclude, ...tracks.filter(t => feedback[t.id]?.value === 'block')].map(trackKey));
  const recentOrder = new Map(recent.map((t, index) => [trackKey(t), index + 1]));
  const affinity = new Map();
  for (const t of tracks) {
    const vote = feedback[t.id]?.value;
    if (vote !== 'more' && vote !== 'less') continue;
    for (const key of [normalize(artistOf(t)), normalize(t.genre)]) {
      if (key) affinity.set(key, (affinity.get(key) || 0) + (vote === 'more' ? .8 : -.65));
    }
  }
  const stylePattern = style === 'afrobeats' ? /afrobeat|afro pop|afropop|afrofusion|amapiano|highlife/
    : style === 'hiphop' ? /hip hop|rap|r b|rnb|rhythm and blues|trap|drill/ : null;
  const pool = tracks.filter(t => feedback[t.id]?.value !== 'block' && !excludes.has(trackKey(t)))
    .map(t => {
      const keys = [normalize(artistOf(t)), normalize(t.genre)];
      const vote = feedback[t.id]?.value;
      const direct = vote === 'more' ? 2 : vote === 'less' ? -8 : 0;
      const blend = keys.reduce((n, k) => n + Math.max(-3, Math.min(3, affinity.get(k) || 0)), 0);
      return { t, key: trackKey(t), score: score(t) + direct + blend + random() * 1.25, recent: recentOrder.get(trackKey(t)) || 0 };
    });
  const remaining = stylePattern ? pool.filter(({ t }) => stylePattern.test(normalize(t.genre))) : pool;
  remaining.sort((a, b) => a.recent - b.recent || b.score - a.score);
  const fresh = new Set(remaining.filter(x => !x.recent).map(x => x.key));
  const picks = [], used = new Set();
  while (picks.length < limit && remaining.length) {
    const candidates = remaining.slice(0, limit * 3);
    const avoidRepeat = fresh.size > 0;
    const tier = avoidRepeat ? candidates.filter(x => !x.recent) : candidates;
    const otherArtists = tier.filter(({ t }) => !previous || normalize(artistOf(t)) !== normalize(artistOf(previous)));
    const ranked = otherArtists.length ? otherArtists : tier;
    if (!ranked.length) break;
    const pick = ranked.reduce((best, x) => !best || x.score + fit(previous, x.t) > best.score + fit(previous, best.t) ? x : best, null);
    previous = pick.t;
    if (!used.has(pick.key)) { used.add(pick.key); picks.push(pick.t.id); }
    fresh.delete(pick.key);
    for (let i = remaining.length - 1; i >= 0; i--) if (remaining[i].key === pick.key) remaining.splice(i, 1);
  }
  return picks;
}
