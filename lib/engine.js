/** Muslim Central only plays its files for podcast apps, which don't say which site is asking. While one of its
 *  lectures is playing, the page sends no referrer (Med chose this, Dec 2026); everything else is left as it was. */
const QUIET = /^https?:\/\/([a-z0-9-]+\.)*muslimcentral\.com\//i;
function quietReferrer(src) {
  let m = document.querySelector('meta[name="referrer"][data-quiet]');
  if (QUIET.test(String(src))) {
    if (!m) { m = document.createElement('meta'); m.name = 'referrer'; m.content = 'no-referrer'; m.dataset.quiet = '1'; document.head.prepend(m); }
  } else if (m) m.remove();
}
// One playback engine for the whole app. Two audio elements take turns so the next song can be
// buffered ahead of time (gapless) and blended in (crossfade). Only one is ever "active".

export const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export class Engine extends EventTarget {
  constructor(a, b, yt = null) {
    super();
    this.els = [a, b];
    this.i = 0;
    this.master = 1;
    this.gain = new Map([[a, 1], [b, 1], [yt, 1]]);
    this.fade = new Map([[a, 1], [b, 1], [yt, 1]]);
    // YouTube-only recordings play in their own player; while one is on, it is the active element
    this.yt = yt; this.ytOn = false;
    this.spareKey = null;
    this.fading = null;
    this.rate = 1;
  }
  get el() { return this.ytOn ? this.yt : this.els[this.i]; }
  get all() { return this.yt ? [...this.els, this.yt] : this.els; }
  get spare() { return this.els[1 - this.i]; }
  /** Dual mode buffers the next song in the second element. iPhone/iPad only allow one playing element in the background. */
  get dual() { return !this.ytOn && (this.native || !IS_IOS); }

  apply(el) { try { el.volume = Math.max(0, Math.min(1, this.master * this.gain.get(el) * this.fade.get(el))); } catch {} }
  setVolume(v) { this.master = v; this.all.forEach(e => this.apply(e)); }
  setRate(r) { this.rate = r; this.all.forEach(e => { e.playbackRate = r; }); }
  /** ReplayGain in dB → volume factor. Browsers can only turn sound down, so loud tracks are lowered to match. */
  static factor(db) { return db === undefined || db === null || isNaN(db) ? 1 : Math.min(1, Math.pow(10, (db + 0) / 20)); }

  load(src, { gainDb, autoplay = true, start = 0 } = {}) {
    this.cancelFade(); quietReferrer(src);
    if (this.yt && String(src).startsWith('yt:')) {
      this.els.forEach(e => e.pause());
      this.ytOn = true;
      this.fade.set(this.yt, 1); this.apply(this.yt);
      this.yt.src = src; this.yt.playbackRate = this.rate;
      return autoplay ? this.yt.play() : Promise.resolve();
    }
    if (this.ytOn) { this.ytOn = false; this.yt.release(); }
    const el = this.el;
    this.spare.pause();
    if (this.spareKey) { this.spare.removeAttribute('src'); this.spare.load(); this.spareKey = null; }
    this.gain.set(el, Engine.factor(gainDb)); this.fade.set(el, 1); this.apply(el);
    el.src = src; el.playbackRate = this.rate;
    if (start > 0) { try { el.currentTime = start; } catch {} }
    return autoplay ? el.play() : Promise.resolve();
  }

  /** Buffers the next song while this one is still playing. */
  preload(key, src, gainDb) {
    if (!this.dual || this.spareKey === key || String(src).startsWith('yt:')) return;
    const s = this.spare;
    if (QUIET.test(String(src)) !== QUIET.test(String(this.el.src || ''))) return;   // the referrer setting is page-wide: only buffer when it matches
    s.pause(); s.preload = 'auto'; s.src = src; s.playbackRate = this.rate;
    this.gain.set(s, Engine.factor(gainDb)); this.fade.set(s, 0); this.apply(s);
    s.load();
    this.spareKey = key;
  }
  hasSpare(key) { return this.dual && this.spareKey === key; }

  /** Switches to the buffered song. seconds = 0 gives a gapless cut, otherwise a crossfade. */
  async advance(seconds = 0) {
    const out = this.el, inn = this.spare;
    this.advancedAt = Date.now();
    this.i = 1 - this.i; this.spareKey = null;
    inn.currentTime = 0;
    this.fade.set(inn, seconds ? 0 : 1); this.apply(inn);
    try { await inn.play(); } catch (e) { this.dispatchEvent(new Event('playfail')); }
    this.dispatchEvent(new Event('switched'));
    if (!seconds) { out.pause(); return; }
    const t0 = performance.now(), dur = seconds * 1000;
    this.cancelFade();
    const tick = () => {
      const k = Math.min(1, (performance.now() - t0) / dur);
      const ease = k * k * (3 - 2 * k);
      this.fade.set(inn, ease); this.fade.set(out, 1 - ease); this.apply(inn); this.apply(out);
      if (k < 1) this.fading = setTimeout(tick, 50);
      else { out.pause(); this.fade.set(out, 1); this.fading = null; }
    };
    tick();
  }
  cancelFade() {
    if (!this.fading) return;
    clearTimeout(this.fading); this.fading = null;
    this.spare.pause();
    this.fade.set(this.el, 1); this.apply(this.el);
  }
}
