// The iPhone app's own player, shaped like an <audio> element so the rest of Fof Music works unchanged.
// Two of these (players 0 and 1) let the next song load ahead and songs blend into each other, like on a computer.

export const toB64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(blob); });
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
      if (this._starting) { if (e.d) this._d = e.d; return; } // do not replace a requested resume point with startup samples
      if (Math.abs(e.t - this._t) > 0.01) this._heard = performance.now();
      // Ignore samples from before a seek until native playback reaches the target.
      if (this._seekTimer !== null && Math.abs(e.t - this._t) < 1.5) this._clearSeek();
      if (this._seekTimer === null) this._t = e.t;
      if (e.d) this._d = e.d;
      this.fire('timeupdate');
    };
    this._handlers = { time: mine(e => { this._alive(); applyTime(e); }) };
    setInterval(async () => {
      // after the app is reopened the phone's "ready" signal can be lost: ask the player directly
      if (!document.hidden && this.readyState < 1 && this._src && !this._src.startsWith('native:') && positionSupported && !checkingPosition && performance.now() - this._loadAt > 1500) {
        const source = this._src, seq = this._seq; checkingPosition = true;
        try { const p = await player.position({ id }); if (p.d && this._src === source && this._seq === seq && this.readyState < 1) this._ready(p.d); }
        catch (e) { if (['UNIMPLEMENTED', 'UNAVAILABLE'].includes(e?.code)) positionSupported = false; } finally { checkingPosition = false; }
        return;
      }
      // the phone can't be asked and never said it was ready: once loading is done, treat the song as ready
      if (!document.hidden && this.readyState < 1 && this._src && !positionSupported && this._loadDone === this._seq && performance.now() - this._loadAt > 2500) this._ready(NaN);
      // playing but the phone has gone quiet: hook up to it again (at most every 10 s)
      if (!this._paused && this._src && performance.now() - Math.max(this._lastEv || 0, this._actAt || 0) > 2000 && performance.now() - this._relistenAt > 10000) this._listen();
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
      if (this._waiting && (this._stateHeard || !this._playedAt || performance.now() - this._playedAt < 1500)) return;
      this._t = Math.min(this._t + 0.5 * this._rate, this._d || Infinity);
      this.fire('timeupdate');
    }, 500);
    this._handlers.ready = mine(e => { this._alive(); this._ready(e.d); });
    this._handlers.state = mine(e => {
      this._alive(); this._stateHeard = true;
      this._waiting = e.state !== 'playing'; this._state = e.state;
      if (e.state === 'playing' && this._starting) return;
      if (e.state === 'playing') { this._heard = performance.now(); if (this._paused) { this._paused = false; this.fire('play'); } this.fire('playing'); }
      else if (e.state === 'waiting' && !this._paused) this.fire('waiting');
    });
    this._handlers.ended = mine(() => { this._alive(); this._paused = true; this.fire('ended'); });
    this._handlers.error = mine(e => {
      // a streamed lecture or song paused for a long time can time out: reopen it once at the same spot
      if (!this._reopened && this._t > 1 && /^https?:/.test(this._src)) {
        this._reopened = true; const at = this._t, play = !this._paused;
        this._pending = at; this.readyState = 0;
        this._loadP = this._load().then(() => { this._t = at; if (this.readyState < 1) this._pending = at; if (play) return this.P.play({ id: this.id }); }).catch(() => {});
        return;
      }
      this.error = { code: 4, message: e.message }; this.fire('error');
    });
    this._handlers.seeked = mine(e => {
      this._alive();
      if (this._seekTimer === null || Math.abs(e.t - this._t) > 0.01) return;
      this._clearSeek();
      this.fire('seeked');
      this.fire('timeupdate');
    });
    this._listen();
  }
  /** Hooks up to the phone's player. Done again if its signals go quiet (they can be dropped when the app's page reloads). */
  async _listen() {
    const old = this._hooks || []; this._hooks = []; this._relistenAt = performance.now();
    for (const h of old) { try { (await h)?.remove?.(); } catch {} }
    for (const [n, f] of Object.entries(this._handlers)) this._hooks.push(this.P.addListener(n, f));
  }
  _alive() { this._lastEv = performance.now(); this._evSrc = this._src; }
  /** True once the phone has sent anything for the song now loaded. */
  get _live() { return this._evSrc === this._src && this._lastEv > this._loadAt; }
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
    this._plays++; this._starting = null; this._clearSeek(); this._pending = null; this._heard = performance.now(); this._waiting = true;
    this._src = v || ''; this._reopened = false; this._t = 0; this._d = NaN; this.readyState = 0; this.error = null; this._paused = true;
    this._loadAt = performance.now(); this._loadP = v ? this._load() : null;
  }
  getAttribute(a) { return a === 'src' ? (this._src || null) : null; }
  removeAttribute(a) { if (a === 'src') { this._plays++; this._seq++; this._starting = null; this._clearSeek(); this._src = ''; this._loadP = null; this._paused = true; this.P.stop({ id: this.id }).catch(() => {}); } }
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
    if (seq === this._seq) this._loadDone = seq;
  }

  async play(at) {
    if (this._starting && !this._paused) return; // repeated Play commands must not bypass an in-flight resume
    if (!this._src) throw Object.assign(new Error('no source'), { name: 'NotSupportedError' });
    const want = Number.isFinite(at) ? Math.max(0, at) : (this._pending ?? this._t);
    const was = this._paused, n = ++this._plays, src = this._src;
    const valid = () => this._plays === n && this._src === src && !this._paused;
    this._actAt = performance.now(); this._paused = false;
    this._want = want; this._playedAt = performance.now();
    if (was && want > 0.5) { this._starting = { n, want }; this._t = want; }
    if (was) this.fire('play');
    try {
      await this._loadP;
      if (!valid()) return;
      if (this._starting?.n === n) {
        const confirmed = await this._prepareStart(want, valid);
        if (!valid()) return;
        if (!confirmed) { // compatibility with older native shells without position()
          await (this._live || src.startsWith('native:') ? this._match(want) : this._reloadAt(want));
          if (!valid()) return;
        }
        this._starting = null;
      }
      if (!valid()) return;
      await this.P.play({ id: this.id });
      if (valid()) await this._verify(want, n);
    } catch (e) {
      if (!valid()) return;
      this._starting = null; this._t = want; this._paused = true;
      this.P.pause({ id: this.id }).catch(() => {});
      this.fire('pause');
      this.error = { code: 4, message: String(e?.message || e) }; this.fire('error');
    }
  }

  /** AVPlayer's seek bridge resolves when the seek is dispatched, not when it finishes.
   *  On cold resume, wait for the actual native position before allowing audio to start. */
  async _prepareStart(want, valid) {
    if (typeof this.P.position !== 'function') return false;
    let lastSeek = -Infinity;
    for (let k = 0; k < 48 && valid(); k++) {
      let p;
      try { p = await this.P.position({ id: this.id }); }
      catch (e) { if (['UNIMPLEMENTED', 'UNAVAILABLE'].includes(e?.code)) return false; }
      if (!valid()) return false;
      if (p?.d > 0 && Number.isFinite(p.t)) {
        if (this.readyState < 1) this._ready(p.d);
        const target = Math.min(want, Math.max(0, p.d - 0.2));
        if (Math.abs(p.t - target) <= 0.35) {
          this._clearSeek(); this._pending = null; this._t = p.t; this._d = p.d;
          return true;
        }
        if (k - lastSeek >= 6) {
          lastSeek = k;
          const seek = await this.P.seek({ id: this.id, time: target, confirmPosition: true });
          if (!valid()) return false;
          if (seek?.confirmed && Number.isFinite(seek.t) && Math.abs(seek.t - target) <= 0.35) {
            this._clearSeek(); this._pending = null; this._t = seek.t; this._d = p.d;
            return true;
          }
        }
      }
      await new Promise(r => setTimeout(r, 125));
    }
    if (valid()) throw new Error('Could not restore the saved playback position');
    return false;
  }
  /** Hands the song to the phone again starting at the spot. Used when the phone hasn't confirmed anything since the
   *  app reopened, so the spot can't be lost on the way (the phone moves there before it makes any sound). */
  async _reloadAt(want) {
    this._clearSeek(); this._pending = want; this.readyState = 0;
    this._loadP = this._load(); await this._loadP;
    this._t = want; this.fire('timeupdate');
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
  pause() { this._plays++; this._starting = null; this._actAt = performance.now(); const was = this._paused; this._paused = true; this.P.pause({ id: this.id }).catch(() => {}); if (!was) this.fire('pause'); }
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
