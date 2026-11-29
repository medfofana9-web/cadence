"""Keep one narrator's performance (timing, flow, expression) and give it another narrator's voice."""
import sys, os, subprocess, json, numpy as np, soundfile as sf, librosa
src, tgt, out = sys.argv[1], sys.argv[2], sys.argv[3]; os.makedirs(out, exist_ok=True)
from chatterbox.vc import ChatterboxVC
vc = ChatterboxVC.from_pretrained(device='cpu'); SR = vc.sr
a, _ = librosa.load(src, sr=SR)
iv = librosa.effects.split(a, top_db=38, frame_length=1024, hop_length=256)   # speech stretches
groups, cur = [], [iv[0]]
for s, e in iv[1:]:                       # gather speech into pieces of up to ~14 s, cut only at pauses
    if (e - cur[0][0]) / SR > 14: groups.append(cur); cur = []
    cur.append((s, e))
groups.append(cur)
res, pos = [], 0
for g in groups:
    s, e = g[0][0], g[-1][1]
    res.append(np.zeros(s - pos, np.float32))
    sf.write('/tmp/piece.wav', a[s:e], SR)
    w = vc.generate(audio='/tmp/piece.wav', target_voice_path=tgt).squeeze(0).numpy()
    res.append(w.astype(np.float32)); pos = e
    print('piece', len(res) // 2, 'of', len(groups), flush=True)
sf.write('/tmp/vc.wav', np.concatenate(res), SR)
EQ = "highpass=f=70,equalizer=f=220:t=q:w=1:g=1.5,equalizer=f=3200:t=q:w=1.5:g=1,"
STEADY = 'acompressor=threshold=-32dB:ratio=3.5:attack=15:release=250:knee=8,'
L = 'I=-18:TP=-1.5:LRA=11'
ff = lambda *x: subprocess.run(['ffmpeg', '-y', '-hide_banner', *x], capture_output=True, text=True)
for name, pre in [('E - Female performance, 11b male voice', ''), ('F - same, a touch deeper', 'asetrate=%d*0.97153,aresample=%d,atempo=1.02930,' % (SR, SR))]:
    ff('-i', '/tmp/vc.wav', '-af', pre + STEADY + EQ.rstrip(','), '-ar', '44100', '/tmp/b.wav')
    r = ff('-i', '/tmp/b.wav', '-af', f'loudnorm={L}:print_format=json', '-f', 'null', '-'); m = json.loads(r.stderr[r.stderr.rindex('{'):r.stderr.rindex('}') + 1])
    ff('-i', '/tmp/b.wav', '-af', f"loudnorm={L}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true", '-b:a', '160k', f'{out}/{name}.mp3')
    print('made', name, flush=True)
