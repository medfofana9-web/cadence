// The iPhone app's own player, shaped like an <audio> element so the rest of Fof Music works unchanged.
// Two of these (players 0 and 1) let the next song load ahead and songs blend into each other, like on a computer.

const toB64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(blob); });
async function fileKey(blob) {
  const head = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
  const h = new Uint8Array(await crypto.subtle.digest('SHA-1', head));
  return [...h.slice(0, 8)].map(b => b.toString(16).padStart(2, '0')).join('') + '-' + blob.size;
}
const files = new Map(); // blob url → file path on the phone

export class NativeAudio extends EventTarget {
  constructor(id, player) {
    super();
    Object.assign(this, { id, P: player, _src: '', _t: 0, _d: NaN, _paused: true, _vol: 1, _rate: 1, readyState: 0, error: null, preload: 'auto', _seq: 0, _loadP: null, _pending: null, _seekTimer: null, _seekId: 0, _plays: 0, _moved: 0, _inner: false, _loadAt: 0 });
    const mine = f => e => { if (e.id === id) f(e); };
    this._heard = performance.now();
    this._waiting = true;
    let checkingPosition = false;
    let positionSupported = typeof player.position === 'function';
    const applyTime = e => {
      if (!Number.isFinite(e.t)) return;
      if (Math.abs(e.t - this._t) > 0.01) this._heard = performance.now();
      // Ignore samples from before a seek until native playback reaches the target.
      if (this._seekTimer !== null && Math.abs(e.t - this._t) < 1.5) this._clearSeek();
      if (this._seekTimer === null) this._t = e.t;
      if (e.d) this._d = e.d;
      this.fire('timeupdate');
    };
    player.addListener('time', mine(applyTime));
    setInterval(async () => {
      // after the app is reopened the phone's "ready" signal can be lost: ask the player directly
      if (!document.hidden && this.readyState < 1 && this._src && !this._src.startsWith('native:') && positionSupported && !checkingPosition && performance.now() - this._loadAt > 1500) {
        const source = this._src, seq = this._seq; checkingPosition = true;
        try { const p = await player.position({ id }); if (p.d && this._src === source && this._seq === seq && this.readyState < 1) this._ready(p.d); } catch {} finally { checkingPosition = false; }
        return;
      }
      if (document.hidden || this._paused || !this._src || this.readyState < 1 ||
          this._seekTimer !== null || performance.now() - this._heard < 1000 || checkingPosition) return;
      if (positionSupported) {
        const source = this._src, seq = this._seq, seek = this._seekId;
        checkingPosition = true;
        try {
          const position = await player.position({ id });
          if (this._src === source && this._seq === seq && this._seekId === seek && !this._paused) {
            this._waiting = !position.playing;
            applyTime(position);
          }
          return;
        } catch (e) {
          // Older sideloaded builds don't expose this method.
          if (!['UNIMPLEMENTED', 'UNAVAILABLE'].includes(e?.code)) return;
          positionSupported = false;
        } finally {
          checkingPosition = false;
        }
      }
      if (this._waiting) return;
      this._t = Math.min(this._t + 0.5 * this._rate, this._d || Infinity);
      this.fire('timeupdate');
    }, 500);
    player.addListener('ready', mine(e => this._ready(e.d)));
    player.addListener('state', mine(e => {
      this._waiting = e.state !== 'playing'; this._state = e.state;
      if (e.state === 'playing') { this._heard = performance.now(); if (this._paused) { this._paused = false; this.fire('play'); } this.fire('playing'); }
      else if (e.state === 'waiting' && !this._paused) this.fire('waiting');
    }));
    player.addListener('ended', mine(() => { this._paused = true; this.fire('ended'); }));
    player.addListener('error', mine(e => {
      // a streamed lecture or song paused for a long time can time out: reopen it once at the same spot
      if (!this._reopened && this._t > 1 && /^https?:/.test(this._src)) {
        this._reopened = true; const at = this._t, play = !this._paused;
        this._pending = at; this.readyState = 0;
        this._loadP = this._load().then(() => { this._t = at; if (this.readyState < 1) this._pending = at; if (play) return this.P.play({ id: this.id }); }).catch(() => {});
        return;
      }
      this.error = { code: 4, message: e.message }; this.fire('error');
    }));
    player.addListener('seeked', mine(e => {
      if (this._seekTimer === null || Math.abs(e.t - this._t) > 0.01) return;
      this._clearSeek();
      this.fire('seeked');
      this.fire('timeupdate');
    }));
  }
  fire(n) { this.dispatchEvent(new Event(n)); }
  _ready(d) {
    if (d) this._d = d;
    if (this.readyState >= 1) return;
    this.readyState = 4;
    const pending = this._pending;
    this._pending = null;
    if (pending !== null) { this._inner = true; this.currentTime = pending; this._inner = false; }
    this.fire('loadedmetadata');
    this.fire('durationchange');
    this.fire('canplay');
  }

  _clearSeek() {
    clearTimeout(this._seekTimer);
    this._seekTimer = null;
    this._seekId++;
  }

  get src() { return this._src; }
  set src(v) {
    this._clearSeek(); this._pending = null; this._heard = performance.now(); this._waiting = true;
    this._src = v || ''; this._reopened = false; this._t = 0; this._d = NaN; this.readyState = 0; this.error = null; this._paused = true;
    this._loadAt = performance.now(); this._loadP = v ? this._load() : null;
  }
  getAttribute(a) { return a === 'src' ? (this._src || null) : null; }
  removeAttribute(a) { if (a === 'src') { this._clearSeek(); this._src = ''; this._loadP = null; this._paused = true; this.P.stop({ id: this.id }).catch(() => {}); } }
  load() {}

  /** Songs saved in the app are handed to the phone's player as a file (once; it's kept). */
  async _resolve(url) {
    if (!url.startsWith('blob:')) return url;
    if (files.has(url)) return files.get(url);
    const b = await fetch(url).then(r => r.blob());
    const ext = /mp4|m4a|aac|alac/.test(b.type) ? 'm4a' : /flac/.test(b.type) ? 'flac' : /wav/.test(b.type) ? 'wav' : /ogg|opus/.test(b.type) ? 'ogg' : 'mp3';
    const name = (await fileKey(b)) + '.' + ext;
    const has = await this.P.hasFile({ name, size: b.size });
    if (has.path) { files.set(url, has.path); return has.path; }
    const CH = 1024 * 1024; let path = '';
    for (let o = 0; o < b.size; o += CH) path = (await this.P.writeFile({ name, data: await toB64(b.slice(o, o + CH)), append: o > 0 })).path;
    files.set(url, path); return path;
  }
  async _load() {
    const seq = ++this._seq;
    const url = await this._resolve(this._src);
    if (seq !== this._seq) return;
    const start = this._pending ?? 0; this._pending = null;
    await this.P.load({ id: this.id, url, autoplay: false, start });
    await this.P.setVolume({ id: this.id, volume: this._vol });
    await this.P.setRate({ id: this.id, rate: this._rate });
  }

  play() {
    if (!this._src) return Promise.reject(Object.assign(new Error('no source'), { name: 'NotSupportedError' }));
    this._actAt = performance.now(); const was = this._paused; this._paused = false; if (was) this.fire('play');
    const want = this._t, n = ++this._plays;
    this._want = want;
    return (this._loadP || Promise.resolve()).then(() => this._match(want)).then(() => this.P.play({ id: this.id })).then(() => this._verify(want, n)).catch(e => { this.error = { code: 4, message: String(e?.message || e) }; this.fire('error'); });
  }
  /** Once sound starts, check the phone really is at the spot; if it started from the top, move it there. */
  async _verify(want, n) {
    if (!(want > 5) || this._src.startsWith('native:') || typeof this.P.position !== 'function') return;
    const src = this._src, moved = this._moved; let tries = 0;
    for (let k = 0; k < 20; k++) {
      await new Promise(r => setTimeout(r, 400));
      if (this._paused || this._src !== src || this._plays !== n || this._moved !== moved) return;
      let p; try { p = await this.P.position({ id: this.id }); } catch { return; }
      if (!p.d) continue;
      if (this.readyState < 1) this._ready(p.d);
      if (p.t >= want - 3) { if (Number.isFinite(p.t)) { this._t = p.t; this.fire('timeupdate'); } return; } // in place
      if (want >= p.d - 1 || tries >= 3) return;
      tries++; this._inner = true; this.currentTime = want; this._inner = false;
    }
  }
  /** After a long pause the phone can drop the song or lose its place. Before playing, make sure it is where the screen says. */
  async _match(want) {
    if (!(want > 1) || this._src.startsWith('native:') || typeof this.P.position !== 'function') return;
    let p; try { p = await this.P.position({ id: this.id }); } catch { return; }
    if (this.readyState < 1) { if (p.d) this._ready(p.d); else return; } // not loaded yet: checked again once sound starts
    if (!p.d) { this._pending = want; this.readyState = 0; this._loadP = this._load(); await this._loadP; this._t = want; if (this.readyState < 1) this._pending = want; return; } // the song was let go: load it again at the spot
    if (Math.abs(p.t - want) > 2 && want < p.d - 1) { this._inner = true; this.currentTime = want; this._inner = false; }
  }
  pause() { this._actAt = performance.now(); const was = this._paused; this._paused = true; this.P.pause({ id: this.id }).catch(() => {}); if (!was) this.fire('pause'); }
  get paused() { return this._paused; }
  get currentTime() { return this._t; }
  set currentTime(v) {
    v = Math.max(0, +v || 0); this._t = v;
    if (!this._inner && !(Math.abs(v - (this._want ?? -9)) < 3)) this._moved++; // you moved the bar yourself
    if (!this._src) return;
    if (this.readyState < 1) { this._pending = v; return; }
    this._clearSeek();
    const id = this._seekId;
    const resumeUpdates = () => { if (this._seekId === id) this._clearSeek(); };
    // Keep the target visible while seeking, then trust native progress again even if the callback is lost.
    this._seekTimer = setTimeout(resumeUpdates, 1500);
    this.P.seek({ id: this.id, time: v }).catch(resumeUpdates);
  }
  get duration() { return this._d; }
  get volume() { return this._vol; }
  set volume(v) { this._vol = v; if (this._src) this.P.setVolume({ id: this.id, volume: v }).catch(() => {}); }
  get playbackRate() { return this._rate; }
  set playbackRate(r) { this._rate = r; if (this._src) this.P.setRate({ id: this.id, rate: r }).catch(() => {}); }
  webkitShowPlaybackTargetPicker() { this.P.routePicker().catch(() => {}); }
  /** Called when a phone call or Siri paused the sound. */
  interrupted() { if (!this._paused) { this._paused = true; this.fire('pause'); } }
}
