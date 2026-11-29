# Original narrator voice: Chatterbox speaking in a timbre made by Kokoro (no real person's voice is used as a reference).
# Delivery: whole paragraphs per pass so emphasis carries across sentences; composed, conversational energy;
# a brief beat after short, weighty sentences; sentence endings left to settle; no forced pauses at commas.
import os, sys, re, json, subprocess, numpy as np, soundfile as sf
sys.path.insert(0, 'tools'); from director import direct
REF = ("I have always believed that the quiet ones are the most dangerous. They watch, they listen, and they wait. "
       "When they finally speak, everyone in the room leans in. Why does that work? Because attention is a kind of power. "
       "Most people give theirs away for free. They talk to fill the silence, and they explain themselves before anyone asks. "
       "But the patient ones keep something back. They let a pause do the work. And when the moment comes, they say exactly one thing, "
       "and it lands. That is the difference between being heard and being remembered.")
if sys.argv[1] == 'warm':
    from kokoro import KPipeline; kp = KPipeline(lang_code='a')
    r = np.concatenate([x.numpy() for _, _, x in kp(REF, voice='am_onyx', speed=.92)]); sf.write('/tmp/ref.wav', r, 24000)
    for vc in ('af_heart', 'af_bella', 'bf_emma'):  # female narrators: Kokoro's own voices, read in the same style
        r = np.concatenate([x.numpy() for _, _, x in KPipeline(lang_code='b' if vc.startswith('b') else 'a')(REF, voice=vc, speed=.92)]); sf.write(f'/tmp/ref_{vc}.wav', r, 24000)
    from chatterbox.tts import ChatterboxTTS; ChatterboxTTS.from_pretrained(device='cpu')
    from faster_whisper import WhisperModel; WhisperModel('base.en', device='cpu', compute_type='int8'); sys.exit()
text, out = open(sys.argv[2]).read(), sys.argv[3]; os.makedirs(out, exist_ok=True)
paras = [p.strip() for p in direct(text).split('\n') if p.strip()]
from chatterbox.tts import ChatterboxTTS
from faster_whisper import WhisperModel
import librosa
W = WhisperModel('base.en', device='cpu', compute_type='int8')
# warmth in the low mids (not extra bass), a touch of clarity, gentle room, then two-pass loudness to -18 LUFS
EQ = ("highpass=f=70,equalizer=f=220:t=q:w=1:g=1.5,equalizer=f=3200:t=q:w=1.5:g=1,equalizer=f=6500:t=q:w=2:g=-1,"
      "acompressor=threshold=-22dB:ratio=3:attack=10:release=150,aecho=0.8:0.8:24:0.08")
LOUD = 'I=-18:TP=-1.5:LRA=11'
def ff(*a): return subprocess.run(['ffmpeg', '-y', '-hide_banner', '-nostats', *a], check=True, capture_output=True, text=True)
def mp3(name, wav, sr, pre=''):
    sf.write('/tmp/a.wav', wav, sr); ff('-i', '/tmp/a.wav', '-af', pre + EQ, '-ar', '44100', '/tmp/b.wav')
    r = ff('-i', '/tmp/b.wav', '-af', f'loudnorm={LOUD}:print_format=json', '-f', 'null', '-')
    m = json.loads(r.stderr[r.stderr.rindex('{'):r.stderr.rindex('}') + 1])
    ff('-i', '/tmp/b.wav', '-af', f"loudnorm={LOUD}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true", '-ar', '44100', '-b:a', '160k', f'{out}/{name}.mp3')
    print('made', name, round(len(wav) / sr, 1), 's', flush=True)
def trim(a, sr):
    idx = np.where(np.abs(a) > 0.012)[0]
    return a[max(0, idx[0] - int(sr * .03)):idx[-1] + int(sr * .08)] if len(idx) else a
def whole(m, p, ex, cfg):
    best = None
    for _ in range(2):
        a = trim(m.generate(p, exaggeration=ex, cfg_weight=cfg, temperature=.8).squeeze(0).numpy(), m.sr)
        if best is None or len(a) > len(best): best = a
        if len(best) / m.sr > len(p.split()) * .3: break
    return best
def silences(a, sr):
    hop = int(sr * .01); rms = np.sqrt(np.convolve(a ** 2, np.ones(hop * 2) / (hop * 2), 'same'))[::hop]
    thr = max(rms.max() * .035, np.percentile(rms, 15) * 2); out, s = [], None
    for i, q in enumerate(rms < thr):
        if q and s is None: s = i
        if not q and s is not None:
            if i - s >= 6 and s > 0: out.append((s * hop, i * hop))
            s = None
    return out
def breaths(a, sr, p, g=(.5, .8)):
    """After each sentence: a natural settle (0.5 s); after a short, weighty sentence: a brief beat (0.8 s). Commas untouched."""
    sents = [s for s in re.split(r'(?<=[.!?])\s+', p) if s.strip()]
    if len(sents) < 2: return a
    gaps = [g[1] if len(s.split()) <= 7 else g[0] for s in sents[:-1]]
    sil = silences(a, sr)
    y = librosa.resample(a, orig_sr=sr, target_sr=16000)
    segs, _ = W.transcribe(y, word_timestamps=True, language='en', beam_size=1)
    words = [w for s in segs for w in s.words]; print('  words heard:', len(words), flush=True)
    ends = [w.end for w in words if re.search(r'[.!?]["”’]?$', w.word.strip())][:len(gaps)]
    picks = []
    for t in ends:
        c = min(sil, key=lambda x: abs(x[0] / sr - t), default=None)
        if c and abs(c[0] / sr - t) < .35 and c not in picks: picks.append(c)
    if len(picks) != len(gaps): print('  could not place every breath; kept the model\'s own'); return a
    keep = int(sr * .05)
    for (s, e), g in sorted(zip(picks, gaps), reverse=True):
        a = np.concatenate([a[:s + keep], np.zeros(max(0, int(sr * g) - 2 * keep), np.float32), a[max(s + keep, e - keep):]])
    return a
# Target delivery, measured from the reference reading (style only): calm phrases (about 5.5 semitones of movement
# inside a phrase, peaks only ~4 above the speaking pitch), every phrase settling lower than it started, even loudness
# (~7 dB swing), about 5.1 syllables a second. Several takes per paragraph; keep the one closest to that.
TARGET = dict(inner=5.5, peak=4.2, settle=1.0, swing=6.7, rate=5.1)
def profile(a, sr):
    y = librosa.resample(a, orig_sr=sr, target_sr=16000); hop = 160; t = .01
    f0, _, _ = librosa.pyin(y, fmin=60, fmax=260, sr=16000, frame_length=1024, hop_length=hop)
    rms = librosa.feature.rms(y=y, frame_length=800, hop_length=hop)[0]; thr = max(np.percentile(rms, 20) * 2.5, rms.max() * .04)
    sp = rms > thr; runs, s0 = [], None
    for i, x in enumerate(sp):
        if x and s0 is None: s0 = i
        if not x and s0 is not None: runs.append([s0, i]); s0 = None
    if s0 is not None: runs.append([s0, len(sp)])
    ph = [runs[0]] if runs else []
    for r in runs[1:]:
        if (r[0] - ph[-1][1]) * t < .18: ph[-1][1] = r[1]
        else: ph.append(r)
    med = np.nanmedian(f0); st = lambda h: 12 * np.log2(h / med); rows = []
    for a0, b0 in ph:
        g = f0[a0:b0]; g = g[~np.isnan(g)]; g = g[(g > med / 1.7) & (g < med * 1.7)]
        if len(g) < 10: continue
        n = len(g); e = rms[a0:b0]
        rows.append((st(np.percentile(g, 90)) - st(np.percentile(g, 10)), st(np.percentile(g, 90)),
                     float(np.median(g[-max(3, n // 6):]) < np.median(g[:max(3, n // 6)])), 20 * np.log10(np.percentile(e, 90) / np.percentile(e, 30) + 1e-9)))
    if not rows: return None
    R = np.array(rows); speech = sp.sum() * t
    on = librosa.onset.onset_detect(y=y, sr=16000, hop_length=hop, units='time')
    return dict(inner=float(np.median(R[:, 0])), peak=float(np.median(R[:, 1])), settle=float(R[:, 2].mean()), swing=float(np.median(R[:, 3])), rate=len(on) / max(speech, .1))
def score(pf):
    if not pf: return 99
    return abs(pf['inner'] - 5.5) / 1.5 + abs(pf['peak'] - 4.2) / 1.5 + (1 - pf['settle']) * 3 + abs(pf['swing'] - 6.7) / 2 + abs(pf['rate'] - 5.1) * 1.5
def best_take(m, p, ex, cfg, temp, n):
    words = len(re.findall(r"[A-Za-z']+", p)); takes = []
    for k in range(n):
        a = trim(m.generate(p, exaggeration=ex, cfg_weight=cfg, temperature=temp).squeeze(0).numpy(), m.sr)
        heard = sum(len(s.words) for s in W.transcribe(librosa.resample(a, orig_sr=m.sr, target_sr=16000), word_timestamps=True, language='en', beam_size=1)[0])
        sc = score(profile(a, m.sr)) + abs(heard - words) * .8      # a missed or added word costs a lot
        print(f'  take {k + 1}: score {sc:.2f}, words {heard}/{words}', flush=True); takes.append((sc, a))
    return min(takes, key=lambda x: x[0])[1]
def render(m, ex, cfg, temp, n, gap_s=(.6, .8)):
    w = [np.zeros(int(m.sr * .35), np.float32)]
    for i, p in enumerate(paras):
        a = best_take(m, p, ex, cfg, temp, n)
        w += [breaths(a, m.sr, p, gap_s), np.zeros(int(m.sr * (1.0 if i == 0 else 1.3)), np.float32)]
    return np.concatenate(w)
# Refinement of Preview 4: read each paragraph several times (always whole, so each take keeps its context), then for
# every sentence keep the take that sounds calmest and settles best, and join the chosen sentences with natural breaths.
def score_s(pf):
    if not pf: return 99
    return abs(pf['inner'] - 5.5) / 1.5 + abs(pf['peak'] - 4.2) / 1.5 + (1 - pf['settle']) * 5 + abs(pf['rate'] - 5.1) * 1.5
def split_sentences(a, sr, n):
    """Cut a take into its n sentences at the quiet between sentence-final words. None if the take can't be split cleanly."""
    segs, _ = W.transcribe(librosa.resample(a, orig_sr=sr, target_sr=16000), word_timestamps=True, language='en', beam_size=1)
    words = [w for s_ in segs for w in s_.words]
    cuts = [(words[k].end + words[k + 1].start) / 2 for k in range(len(words) - 1) if re.search(r'[.!?]["”’]?$', words[k].word.strip())]
    if len(cuts) != n - 1: return None
    b = [0] + [int(c * sr) for c in cuts] + [len(a)]
    return [(trim(a[b[k]:b[k + 1]], sr), len(re.findall(r"[A-Za-z']+", ''.join(w.word for w in words if b[k] / sr <= w.start < b[k + 1] / sr)))) for k in range(n)]
def best_sentences(m, p, ex, cfg, temp, n):
    sents = [x for x in re.split(r'(?<=[.!?])\s+', p) if x.strip()]
    want = [len(re.findall(r"[A-Za-z']+", x)) for x in sents]
    if len(sents) < 2: return [best_take(m, p, ex, cfg, temp, 3)], sents
    pool = [[] for _ in sents]
    for k in range(n):
        a = trim(m.generate(p, exaggeration=ex, cfg_weight=cfg, temperature=temp).squeeze(0).numpy(), m.sr)
        parts = split_sentences(a, m.sr, len(sents))
        if not parts: print(f'  take {k + 1}: could not split, skipped', flush=True); continue
        for j, (seg, heard) in enumerate(parts): pool[j].append((score_s(profile(seg, m.sr)) + abs(heard - want[j]) * 2, seg))
        print(f'  take {k + 1}: split into {len(parts)} sentences', flush=True)
    if any(not x for x in pool): return [best_take(m, p, ex, cfg, temp, 3)], [p]
    pick = [min(x, key=lambda y: y[0]) for x in pool]
    print('  sentence scores:', ' '.join(f'{x[0]:.1f}' for x in pick), flush=True)
    return [x[1] for x in pick], sents
def render2(m, ex, cfg, temp, n):
    w = [np.zeros(int(m.sr * .35), np.float32)]
    for i, p in enumerate(paras):
        segs, sents = best_sentences(m, p, ex, cfg, temp, n)
        for j, (seg, st_) in enumerate(zip(segs, sents)):
            w.append(seg)
            if j < len(segs) - 1: w.append(np.zeros(int(m.sr * (.75 if len(st_.split()) <= 7 else .55)), np.float32))
        w.append(np.zeros(int(m.sr * (1.0 if i == 0 else 1.3)), np.float32))
    return np.concatenate(w)
LEVEL = 'acompressor=threshold=-28dB:ratio=3:attack=20:release=300:knee=6,'   # evens out loud/soft swings gently
# Preview 6 was the favourite. Next: headings are no longer read on their own (the model stumbles on one-word lines);
# they're read together with the paragraph that follows, so they get context, then given their own pause.
# More tries per paragraph (6) so each sentence has more good versions to choose from.
def render3(m, ex, cfg, temp, n):
    groups, cur = [], []
    for p in paras:
        cur.append(p)
        if len(p.split()) > 12: groups.append(cur); cur = []      # a real paragraph closes the group
    if cur: groups.append(cur)
    w = [np.zeros(int(m.sr * .35), np.float32)]
    for gi, g in enumerate(groups):
        text = ' '.join(g)
        ends = set(); k = 0                                       # sentence numbers that end a heading/paragraph
        for p in g: k += len([x for x in re.split(r'(?<=[.!?])\s+', p) if x.strip()]); ends.add(k - 1)
        segs, sents = best_sentences(m, text, ex, cfg, temp, n)
        if len(segs) == 1: w += [segs[0]]
        else:
            for j, (seg, st_) in enumerate(zip(segs, sents)):
                w.append(seg)
                if j < len(segs) - 1: w.append(np.zeros(int(m.sr * (.95 if j in ends else .75 if len(st_.split()) <= 7 else .55)), np.float32))
        w.append(np.zeros(int(m.sr * 1.3), np.float32))
    return np.concatenate(w)
# Preview 8, improved: (1) every sentence must come to rest - a take whose last words don't fall in pitch scores worse;
# (2) a sentence that still scores badly after the whole-paragraph takes gets extra tries, each read together with the
# sentence before it (so it keeps context) and then cut out of that read.
def final_drop(a, sr):
    y = librosa.resample(a, orig_sr=sr, target_sr=16000)
    f0, _, _ = librosa.pyin(y, fmin=60, fmax=260, sr=16000, frame_length=1024, hop_length=160)
    v = f0[~np.isnan(f0)]
    if len(v) < 15: return 0.0
    return float(12 * np.log2(np.median(v[-max(5, len(v) * 3 // 10):]) / np.median(v)))
def score_s2(seg, sr, heard, want):
    return score_s(profile(seg, sr)) + max(0, final_drop(seg, sr) + 2) * 1.5 + abs(heard - want) * 2
# Preview 11: also reward the lift on the word that carries the idea (Poe's stressed words rise about 4 semitones)
LIFT = True
def score_s2(seg, sr, heard, want):
    pf = profile(seg, sr)
    sc = score_s(pf) + max(0, final_drop(seg, sr) + 2) * 1.5 + abs(heard - want) * 2
    if LIFT and pf: sc += max(0, 3.6 - pf['peak']) * 2.0
    return sc
def beats(p):
    """A short beat before the clause that carries the idea: a comma before 'and/but/so/or/yet/because' when it starts a new
    thought (3+ words in), without touching the words themselves."""
    return re.sub(r'(\b\w+(?:\s+[\w\'-]+){2,})\s+(and|but|so|or|yet|because)\s+(?=\w)', lambda m: m.group(1) + ', ' + m.group(2) + ' ' if not m.group(1).rstrip().endswith(',') else m.group(0), p)
def best_sentences2(m, p, ex, cfg, temp, n, retries=4, bar=8):
    sents = [x for x in re.split(r'(?<=[.!?])\s+', p) if x.strip()]
    want = [len(re.findall(r"[A-Za-z']+", x)) for x in sents]
    pool = [[] for _ in sents]
    for k in range(n):
        a = trim(m.generate(p, exaggeration=ex, cfg_weight=cfg, temperature=temp).squeeze(0).numpy(), m.sr)
        parts = split_sentences(a, m.sr, len(sents)) if len(sents) > 1 else [(a, len(re.findall(r"[A-Za-z']+", p)))]
        if not parts: continue
        for j, (seg, heard) in enumerate(parts): pool[j].append((score_s2(seg, m.sr, heard, want[j]), seg))
    for j in range(len(sents)):
        best = min(pool[j], key=lambda y: y[0]) if pool[j] else (99, None)
        tries = 0
        lim = (6 if text.startswith('#CHUNK') else 10) if want[j] <= 3 else retries
        while best[0] > bar and tries < lim:
            tries += 1
            if j == 0:
                a = trim(m.generate(sents[0], exaggeration=ex, cfg_weight=cfg, temperature=temp).squeeze(0).numpy(), m.sr)
                parts = [None, (a, len(re.findall(r"[A-Za-z']+", sents[0])))]
            else:
                a = trim(m.generate(sents[j - 1] + ' ' + sents[j], exaggeration=ex, cfg_weight=cfg, temperature=temp).squeeze(0).numpy(), m.sr)
                parts = split_sentences(a, m.sr, 2)
            if parts:
                sc = score_s2(parts[1][0], m.sr, parts[1][1], want[j])
                if sc < best[0]: best = (sc, parts[1][0])
        pool[j] = best
        print(f'  sentence {j + 1}: score {best[0]:.1f} after {tries} extra tries', flush=True)
    return [x[1] for x in pool], sents
def render4(m, ex, cfg, temp, n):
    groups, cur = [], []
    for p in paras:
        cur.append(p)
        if len(p.split()) > 12: groups.append(cur); cur = []
    if cur: groups.append(cur)
    w = [np.zeros(int(m.sr * .35), np.float32)]
    for g in groups:
        ends = set(); k = 0
        for p in g: k += len([x for x in re.split(r'(?<=[.!?])\s+', p) if x.strip()]); ends.add(k - 1)
        segs, sents = best_sentences2(m, ' '.join(g), ex, cfg, temp, n)
        for j, (seg, st_) in enumerate(zip(segs, sents)):
            if seg is None: continue
            w.append(seg)
            if j < len(segs) - 1: w.append(np.zeros(int(m.sr * (.95 if j in ends else .75 if len(st_.split()) <= 7 else .55)), np.float32))
        w.append(np.zeros(int(m.sr * 1.3), np.float32))
    return np.concatenate(w)
# ---- Whole chapters: each machine reads one slice, in the Preview 11b voice ----
if text.startswith('#CHUNK'):
    LIFT = True
    def pieces(p, maxw=60):
        """Long paragraphs are read in parts of up to ~60 words (whole sentences), so the model never runs out of breath."""
        sents = [x for x in re.split(r'(?<=[.!?])\s+', p) if x.strip()]; out, cur = [], []
        for x in sents:
            if cur and len(' '.join(cur + [x]).split()) > maxw: out.append(' '.join(cur)); cur = []
            cur.append(x)
        if cur: out.append(' '.join(cur))
        return out
    cv = os.environ.get('CHUNK_VOICE')  # e.g. af_heart: the warm female narrator
    m = ChatterboxTTS.from_pretrained(device='cpu'); m.prepare_conditionals(f'/tmp/ref_{cv}.wav' if cv else '/tmp/ref.wav', exaggeration=.72)
    w = [np.zeros(int(m.sr * .2), np.float32)]
    paras2 = [x for x in paras if x.strip('#') != 'CHUNK']
    for pi, p in enumerate(paras2):
        for qi, q in enumerate(pieces(p)):
            segs, sents = best_sentences2(m, q, .72, .5, .65, 3, retries=2)
            for j, (seg, st_) in enumerate(zip(segs, sents)):
                if seg is None:  # nothing usable came back for this sentence: read it on its own
                    seg = trim(m.generate(st_, exaggeration=.72, cfg_weight=.5, temperature=.65).squeeze(0).numpy(), m.sr)
                w.append(seg); w.append(np.zeros(int(m.sr * (.75 if len(st_.split()) <= 7 else .55)), np.float32))
        w[-1] = np.zeros(int(m.sr * (1.0 if len(p.split()) <= 6 else 1.2)), np.float32)
        print(f'  paragraph {pi + 1}/{len(paras2)} done', flush=True)
    sf.write(f'{out}/chunk.wav', np.concatenate(w), m.sr); print('chunk done', flush=True); sys.exit()
# ---- Narrator comparison on another chapter: same Preview 11b reading, different voices ----
NARRATORS = [('Law 4 preview - Female, American warm (from Kokoro Heart)', 'af_heart'), ('Law 4 preview - Female, American bright (from Kokoro Bella)', 'af_bella'),
             ('Law 4 preview - Female, British (from Kokoro Emma)', 'bf_emma'), ('Law 4 preview - Male, Preview 11b voice', None)]
if os.environ.get('NARRATOR_SET'):
    LIFT = True
    nm, vc = NARRATORS[int(sys.argv[4])]
    m = ChatterboxTTS.from_pretrained(device='cpu'); m.prepare_conditionals(f'/tmp/ref_{vc}.wav' if vc else '/tmp/ref.wav', exaggeration=.72)
    STEADY = 'acompressor=threshold=-32dB:ratio=3.5:attack=15:release=250:knee=8,'
    UP = 2 ** (0.5 / 12) if not vc else 1.0
    mp3(nm, render4(m, .72, .5, .65, 6), m.sr, (f'asetrate={m.sr}*{UP:.5f},aresample={m.sr},atempo={1 / UP:.5f},' if vc is None else '') + STEADY); sys.exit()
# One variant per machine, all running at the same time. Edit this list for each round.
# name, exaggeration, cfg, temperature, takes, extra beats
VARIANTS = [
    ('Law 3 preview 11 - Preview 10 with all five upgrades', .72, .5, .65, 6, True),
    ('Law 3 preview 11b - same, without the extra beats', .72, .5, .65, 6, False),
]
name, ex, cfg, temp, n, bt = VARIANTS[int(sys.argv[4]) if len(sys.argv) > 4 else 0]
if bt: paras = [beats(p) for p in paras]; print('text with beats:', len(paras), 'paragraphs', flush=True)
m = ChatterboxTTS.from_pretrained(device='cpu')
m.prepare_conditionals('/tmp/ref.wav', exaggeration=ex)
# steadier volume, and half a step lighter (same speed)
STEADY = 'acompressor=threshold=-32dB:ratio=3.5:attack=15:release=250:knee=8,'
UP = 2 ** (0.5 / 12)
mp3(name, render4(m, ex, cfg, temp, n), m.sr, f'asetrate={m.sr}*{UP:.5f},aresample={m.sr},atempo={1 / UP:.5f},' + STEADY)
