// Problem reports: when something breaks that shouldn't (a crash, a song or lecture that won't play, a catalog that
// won't load), Fof Music sends a short note to the cloud. An hourly check turns new notes into GitHub issues and a
// nightly task fixes them. Notes hold only what went wrong and where: never your songs, logins, keys or full links.
import * as cloud from './cloud.js';

const MAX = 25, seen = new Set(), queue = [];
let sent = 0, timer = null, ctx = () => ({});

/** Links lose their query and fragment (where tokens live); emails and long tokens are blanked. */
export const clean = s => String(s ?? '')
  .replace(/(https?:\/\/[^\s?#'"]+)[?#][^\s'"]*/g, '$1')
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>')
  .replace(/\b(ey[\w-]{20,}\.[\w-]+\.[\w-]+|[A-Za-z0-9_-]{40,})\b/g, '<token>')
  .slice(0, 1500);

const platform = () => window.Capacitor?.isNativePlatform?.() || /FofMusicApp/.test(navigator.userAgent) ? 'iphone-app'
  : window.fofDesktop ? 'mac-app' : /iPhone|iPad/.test(navigator.userAgent) ? 'iphone-web' : 'web';

/** kind: crash | promise | playback | load | other. Same problem twice in one session is sent once. */
export function report(kind, message, detail = '') {
  try {
    message = clean(message || 'Unknown problem'); detail = clean(detail);
    if (!navigator.onLine && /fetch|network|load failed|offline/i.test(message)) return;
    if (/ResizeObserver loop|Script error\.?$|AbortError|The play\(\) request was interrupted|NotAllowedError/i.test(message)) return; // harmless browser noise
    const sig = (kind + ':' + message.replace(/\d+/g, '#')).slice(0, 200);
    if (seen.has(sig) || sent + queue.length >= MAX) return; seen.add(sig);
    let c = {}; try { c = ctx() || {}; } catch {}
    queue.push({ kind, message, detail, sig, route: clean(c.route || location.hash.slice(1)).slice(0, 120), version: String(c.version || 'dev').slice(0, 12),
      platform: platform(), online: navigator.onLine, signed_in: !!c.signedIn, ua: navigator.userAgent.slice(0, 160) });
    clearTimeout(timer); timer = setTimeout(flush, 4000);
  } catch {}
}

async function flush() {
  if (!queue.length || !navigator.onLine) return;
  const batch = queue.splice(0, queue.length);
  try {
    const c = await cloud.sb(); if (!c) return;
    const { error } = await c.from('app_reports').insert(batch);
    if (error) throw error; sent += batch.length;
  } catch (e) { if (!/app_reports|relation|schema cache|permission|row-level/i.test(String(e?.message))) queue.unshift(...batch.slice(0, MAX)); }
}

/** Start listening. getCtx() returns { route, version, signedIn }. */
export function start(getCtx) {
  ctx = getCtx || ctx;
  addEventListener('error', e => {
    const t = e.target;
    if (t && (t.tagName === 'AUDIO' || t.tagName === 'VIDEO')) {
      const src = t.currentSrc || t.src || ''; if (!src || src.startsWith('blob:') || src.startsWith('capacitor:') || src.startsWith('file:')) return;
      const host = (() => { try { const u = new URL(src); return u.host + u.pathname.split('/').slice(0, 2).join('/'); } catch { return ''; } })();
      return report('playback', `Audio didn't play (error ${t.error?.code || '?'}) from ${host}`, src);
    }
    if (t && t !== window && t.tagName) return; // a missing picture is not a problem
    report('crash', e.message || 'Error', `${e.filename || ''}:${e.lineno || ''}:${e.colno || ''}\n${e.error?.stack || ''}`);
  }, true);
  addEventListener('unhandledrejection', e => { const r = e.reason; report('promise', r?.message || String(r), r?.stack || ''); });
  addEventListener('online', flush);
  addEventListener('pagehide', flush);
}
