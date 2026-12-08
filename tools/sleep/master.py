"""Makes Fof Music's sleep sounds from openly licensed field recordings:
1. a sound classifier (YAMNet) listens to every half second and anything that isn't rain (birds, voices, cars, steps) is cut out,
2. what's left is joined with soft crossfades,
3. mastered for sleep: no harsh hiss, sudden drips and thunder cracks tamed, even loudness,
4. checked again, with a spectrogram of each finished sound."""
import csv, json, os, subprocess, time, urllib.request, urllib.parse
import numpy as np, soundfile as sf, tensorflow_hub as hub
UA = {'User-Agent': 'FofMusicSleepSounds/1.0 (https://medfofana9-web.github.io/cadence/) python-urllib'}
FP = 'https://commons.wikimedia.org/wiki/Special:FilePath/'
SOUNDS = {   # id: (title, source files, extra mastering, credit)
  'soft-rain': ('Soft rain', ['Calm rain.wav'], 'lowpass=f=11000', 'Calm rain, Wikimedia Commons, CC BY-SA 4.0'),
  'rain-roof': ('Rain on roof', ['Regen op een pannendak - SoundCloud - Beeld en Geluid.ogg'], 'lowpass=f=10000', 'Regen op een pannendak, Beeld en Geluid, CC BY-SA 3.0'),
  'rain-drips': ('Rain and drips', ['Regen met druipwater - SoundCloud - Beeld en Geluid.ogg'], 'lowpass=f=10000', 'Regen met druipwater, Beeld en Geluid, CC BY-SA 3.0'),
  'thunder': ('Distant thunder', [f'Thunderstorm after hot summer day 17 minutes 0{i} of 04.ogg' for i in range(1, 5)], 'lowpass=f=8000', 'Thunderstorm after hot summer day, Wikimedia Commons, public domain'),
}
INTRUDE = ('Bird', 'Pigeon', 'Crow', 'Chirp', 'Tweet', 'Speech', 'Conversation', 'Narration', 'Child', 'Laughter', 'Dog', 'Bark', 'Car', 'Motor vehicle', 'Truck',
           'Engine', 'Train', 'Siren', 'Music', 'Musical instrument', 'Walk, footsteps', 'Door', 'Knock', 'Bell', 'Insect', 'Cricket', 'Frog', 'Cough', 'Sneeze', 'Aircraft', 'Helicopter')
m = hub.load('https://tfhub.dev/google/yamnet/1')
names = [r['display_name'] for r in csv.DictReader(open(m.class_map_path().numpy().decode()))]
bad_idx = [i for i, n in enumerate(names) if n.startswith(INTRUDE)]
def listen(path):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path, '-ac', '1', '-ar', '16000', '/tmp/l.wav'], check=True)
    y, _ = sf.read('/tmp/l.wav', dtype='float32'); sc = m(y)[0].numpy()
    return sc, sc[:, bad_idx].max(1)
def fetch(name):
    f = 'raw/' + ''.join(c for c in name if c.isalnum())[:50] + os.path.splitext(name)[1]
    if os.path.exists(f): return f
    for k in range(6):
        try:
            time.sleep(3); open(f, 'wb').write(urllib.request.urlopen(urllib.request.Request(FP + urllib.parse.quote(name.replace(' ', '_')), headers=UA), timeout=900).read()); return f
        except Exception as e: time.sleep(15 + 15 * k); err = e
    raise err
os.makedirs('raw', exist_ok=True); os.makedirs('out/sounds', exist_ok=True)
report, meta = [], []
for sid, (title, files, extra, credit) in SOUNDS.items():
    parts = []
    for name in files:
        f = fetch(name)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f, '-ac', '2', '-ar', '44100', '-c:a', 'pcm_f32le', f + '.w.wav'], check=True)
        x, sr = sf.read(f + '.w.wav', dtype='float32', always_2d=True)
        _, bad = listen(f + '.w.wav')
        keep = np.ones(len(x), bool)
        for i in np.where(bad > 0.25)[0]:                      # cut 3 s around anything that isn't rain
            a = max(0, int((i * 0.48 - 3) * sr)); b = min(len(x), int((i * 0.48 + 3.96) * sr)); keep[a:b] = False
        edges = np.flatnonzero(np.diff(np.r_[0, keep.astype(int), 0])); runs = [(a, b) for a, b in zip(edges[::2], edges[1::2]) if b - a > 20 * sr]
        cut = 1 - sum(b - a for a, b in runs) / len(x)
        report.append(f'{title}: {name} — {len(x)/sr:.0f}s, removed {cut*100:.0f}% ({len(runs)} clean stretches)')
        parts += [x[a:b] for a, b in runs]
    fade = int(3 * 44100); y = parts[0]
    for p in parts[1:]:                                         # equal-power crossfade between stretches
        t = np.linspace(0, np.pi / 2, fade)[:, None]
        y = np.concatenate([y[:-fade], y[-fade:] * np.cos(t) + p[:fade] * np.sin(t), p[fade:]])
    sf.write('/tmp/joined.wav', y, 44100, subtype='FLOAT')
    chain = ('highpass=f=35,' + extra + ',equalizer=f=5500:t=o:w=2:g=-3,equalizer=f=180:t=o:w=1.5:g=1.5,'
             'acompressor=threshold=-26dB:ratio=3:attack=4:release=180:knee=6,alimiter=limit=0.35:attack=2:release=80:level=false,'
             'loudnorm=I=-21:TP=-4:LRA=4,afade=t=in:d=2,areverse,afade=t=in:d=2,areverse')
    out = f'out/sounds/{sid}.m4a'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', '/tmp/joined.wav', '-af', chain, '-ar', '44100', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out], check=True)
    sc, bad = listen(out)
    top = {}
    for row in sc: top[names[row.argmax()]] = top.get(names[row.argmax()], 0) + 1
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', out, '-ac', '1', '-ar', '44100', '/tmp/o.wav'], check=True)
    o, _ = sf.read('/tmp/o.wav'); w = 22050
    rms = np.array([20 * np.log10(np.sqrt(np.mean(o[i:i + w] ** 2)) + 1e-9) for i in range(0, len(o) - w, w)])
    pk = np.array([20 * np.log10(np.max(np.abs(o[i:i + w])) + 1e-9) for i in range(0, len(o) - w, w)])
    dur = len(o) / 44100
    report.append(f'  → {sid}.m4a {dur/60:.1f} min, {os.path.getsize(out)/1e6:.1f} MB; loudness 10–90%: {np.percentile(rms,10):.1f} to {np.percentile(rms,90):.1f} dB; '
                  f'peaks over median+15dB: {int((pk - np.median(rms) > 15).sum())}; anything-not-rain frames left: {int((bad > 0.25).sum())}; mostly '
                  + ', '.join(f'{k} {round(100*v/len(sc))}%' for k, v in sorted(top.items(), key=lambda x: -x[1])[:4]))
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', out, '-lavfi', 'showspectrumpic=s=1400x260:legend=1:scale=log:fscale=log', f'out/{sid}.png'])
    meta.append({'id': sid, 'title': title, 'file': f'sounds/{sid}.m4a', 'duration': round(dur), 'credit': credit})
json.dump(meta, open('out/sounds/sounds.json', 'w'), indent=1)
open('out/report.txt', 'w').write('\n'.join(report)); print('\n'.join(report))
