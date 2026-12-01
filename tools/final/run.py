# Voice previews for the narrator: one passage, three ways of reading it, each checked by a listener model afterwards.
#   kokoro  - the current male voice, reading whole paragraphs with the new pronunciation fixes
#   male    - the expressive engine in the deep male voice, with a director that picks the tone for each paragraph
#   vc      - the expressive engine reading in the warm female performance, then turned into the deep male voice
import os, sys, re, json, subprocess, numpy as np, soundfile as sf
V, OUT = sys.argv[1], 'out'; os.makedirs(OUT, exist_ok=True)
TEXT = open('tools/final/passage.txt').read().strip()
PARAS = [p.strip() for p in TEXT.split('\n') if p.strip()]
# how the expressive engine should say the names (it reads spelling, not phonemes)
RESPELL = {'Yunus': 'Yoonus', 'Allah': 'Allaah', 'Quran': 'Qur-aan', 'Nineveh': 'Nineveh'}
def respell(t):
    for k, v in RESPELL.items(): t = re.sub(rf'\b{k}\b', v, t)
    return t
# The director: the tone each paragraph calls for, and when to hold back.
def tone(p):
    if re.search(r'no god but You|Glory be|Quran tells|verses?', p): return 'reverent'
    if '"' in p or '!' in p: return 'dramatic'
    if len(p.split()) <= 14: return 'weighty'
    return 'narration'
STYLE = {  # exaggeration, cfg (lower = slower, more deliberate), temperature, pause after the paragraph
    'narration': (.55, .5, .62, 1.0), 'weighty': (.62, .45, .62, 1.15), 'dramatic': (.9, .5, .72, 1.0), 'reverent': (.42, .32, .55, 1.3)}
EQ = ("highpass=f=70,equalizer=f=220:t=q:w=1:g=1.5,equalizer=f=3200:t=q:w=1.5:g=1,equalizer=f=6500:t=q:w=2:g=-1,"
      "acompressor=threshold=-32dB:ratio=3.5:attack=15:release=250:knee=8,acompressor=threshold=-22dB:ratio=3:attack=10:release=150,aecho=0.8:0.8:24:0.08")
def ff(*a): return subprocess.run(['ffmpeg', '-y', '-hide_banner', '-nostats', *a], check=True, capture_output=True, text=True)
def master(wav, sr, name, pre=''):
    sf.write('/tmp/a.wav', wav, sr); ff('-i', '/tmp/a.wav', '-af', pre + EQ, '-ar', '44100', '/tmp/b.wav')
    r = ff('-i', '/tmp/b.wav', '-af', 'loudnorm=I=-18:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-')
    m = json.loads(r.stderr[r.stderr.rindex('{'):r.stderr.rindex('}') + 1])
    ff('-i', '/tmp/b.wav', '-af', f"loudnorm=I=-18:TP=-1.5:LRA=11:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true", '-b:a', '160k', f'{OUT}/{name}.mp3')

if V == 'kokoro':
    sys.path.insert(0, 'tools'); import narrate_live as N
    k = N.Kokoro('am_onyx'); w = [np.zeros(int(k.sr * .4), np.float32)]
    for p in PARAS:
        for c, end in N.sentences(p, k.limit):
            w.append(k(N.speakable(c)).astype(np.float32)); w.append(np.zeros(int(k.sr * (.8 if end else .3)), np.float32))
    sf.write('/tmp/k.wav', np.concatenate(w), k.sr); ff('-i', '/tmp/k.wav', '-af', 'loudnorm=I=-18:TP=-1.5:LRA=11', '-b:a', '160k', f'{OUT}/A - Current male voice, fixed.mp3')
    sys.exit()

if V.startswith('clone-turbo'):
    import time, torch
    from chatterbox.tts_turbo import ChatterboxTurboTTS
    sys.path.insert(0, 'tools'); import narrate_live as N
    m = ChatterboxTurboTTS.from_pretrained(device='cpu'); m.prepare_conditionals('/tmp/clone.wav')
    t0 = time.time(); w = [np.zeros(int(m.sr * .35), np.float32)]
    def pieces(p, maxw=int(os.environ.get('MAXW', '70'))):
        sents = [x for x in re.split(r'(?<=[.!?])\s+', p) if x.strip()]; out, cur = [], []
        for x in sents:
            if cur and len(' '.join(cur + [x]).split()) > maxw: out.append(' '.join(cur)); cur = []
            cur.append(x)
        if cur: out.append(' '.join(cur))
        return out
    for i, p in enumerate(PARAS):
        temp = {'reverent': .6, 'dramatic': .85}.get(tone(p), .75)
        for q in pieces(respell(p).replace('Allaah', 'Allah')):
            n = len(q.split()); best = None
            for _ in range(3):
                a = m.generate(q, temperature=temp).squeeze(0).numpy(); idx = np.where(np.abs(a) > .012)[0]; a = a[max(0, idx[0] - 700):idx[-1] + 2000] if len(idx) else a
                spw = len(a) / m.sr / n
                if .24 <= spw <= .55: best = a; break
                best = a if best is None else best
            w.append(best.astype(np.float32)); w.append(np.zeros(int(m.sr * (.75 if q.rstrip().endswith(('?', '!', '"')) else .45)), np.float32))
        w[-1] = np.zeros(int(m.sr * (1.1 if tone(p) != 'reverent' else 1.3)), np.float32)
    a = np.concatenate(w); took = time.time() - t0
    print(f'TURBO audio {len(a)/m.sr:.0f}s took {took:.0f}s on CPU', flush=True)
    open(f'{OUT}/turbo-speed.txt', 'w').write(f'audio {len(a)/m.sr:.0f}s, render {took:.0f}s on 4-core CPU\n')
    master(a, m.sr, os.environ.get('LABEL', 'E - fast'))
    sys.exit()

# expressive engine: reuse the tested reading code (takes, sentence picking by the listener model)
open('/tmp/text.txt', 'w').write(TEXT); sys.argv = ['preview.py', 'render', '/tmp/text.txt', '/tmp/x']
G = {'__name__': 'p'}; exec(open('tools/preview.py').read().split('# ---- Whole chapters')[0], G)
from chatterbox.tts import ChatterboxTTS
ref = '/tmp/ref_af_heart.wav' if V == 'vc' else '/tmp/clone.wav' if V.startswith('clone') else '/tmp/ref.wav'
m = ChatterboxTTS.from_pretrained(device='cpu')
def pieces(p, maxw=60):
    sents = [x for x in re.split(r'(?<=[.!?])\s+', p) if x.strip()]; out, cur = [], []
    for x in sents:
        if cur and len(' '.join(cur + [x]).split()) > maxw: out.append(' '.join(cur)); cur = []
        cur.append(x)
    if cur: out.append(' '.join(cur))
    return out
w, plan = [np.zeros(int(m.sr * .35), np.float32)], []
for i, p in enumerate(PARAS):
    t = 'weighty' if i == 0 else tone(p); ex, cfg, temp, after = STYLE[t]; plan.append((t, p[:50]))
    m.prepare_conditionals(ref, exaggeration=ex)
    for q in pieces(respell(G['direct'](p))):
        segs, sents = G['best_sentences2'](m, q, ex, cfg, temp, 3, retries=3)
        for seg, st_ in zip(segs, sents):
            if seg is None: seg = G['trim'](m.generate(st_, exaggeration=ex, cfg_weight=cfg, temperature=temp).squeeze(0).numpy(), m.sr)
            w.append(seg); w.append(np.zeros(int(m.sr * (.75 if len(st_.split()) <= 7 else .55)), np.float32))
    w[-1] = np.zeros(int(m.sr * after), np.float32)
    print('paragraph', i + 1, t, flush=True)
a = np.concatenate(w); json.dump(plan, open(f'{OUT}/plan.json', 'w'), indent=1)
if V.startswith('clone'):
    master(a, m.sr, 'D - ' + V.split(':', 1)[1])
elif V == 'male':
    UP = 2 ** (0.5 / 12)
    master(a, m.sr, 'B - Expressive male voice', f'asetrate={m.sr}*{UP:.5f},aresample={m.sr},atempo={1 / UP:.5f},')
else:
    sf.write('/tmp/fem.wav', a, m.sr)
    from chatterbox.vc import ChatterboxVC
    import librosa
    vc = ChatterboxVC.from_pretrained(device='cpu'); SR = vc.sr
    y, _ = librosa.load('/tmp/fem.wav', sr=SR)
    iv = librosa.effects.split(y, top_db=38, frame_length=1024, hop_length=256); groups, cur = [], [iv[0]]
    for s, e in iv[1:]:
        if (e - cur[0][0]) / SR > 14: groups.append(cur); cur = []
        cur.append((s, e))
    groups.append(cur); res, pos = [], 0
    for g in groups:
        s, e = g[0][0], g[-1][1]; res.append(np.zeros(s - pos, np.float32)); sf.write('/tmp/piece.wav', y[s:e], SR)
        res.append(vc.generate(audio='/tmp/piece.wav', target_voice_path='/tmp/ref.wav').squeeze(0).numpy().astype(np.float32)); pos = e
    master(np.concatenate(res), SR, 'C - Fluent performance, male voice', 'asetrate=%d*0.97153,aresample=%d,atempo=1.02930,' % (SR, SR))
