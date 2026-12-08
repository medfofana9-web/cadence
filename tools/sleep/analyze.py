"""Downloads candidate rain recordings and 'listens' to each one: a sound classifier (YAMNet) labels every second,
so voices, birds, dogs, cars or music can be found and cut; ffmpeg measures loudness and sudden spikes."""
import json, os, subprocess, sys, time, urllib.request, urllib.parse, csv
import numpy as np, soundfile as sf, tensorflow_hub as hub, tensorflow as tf
UA = {'User-Agent': 'FofMusicSleepSounds/1.0 (https://medfofana9-web.github.io/cadence/) python-urllib'}
PICK = sys.argv[1:] or open('tools/sleep/analyze.txt').read().split('\n')
os.makedirs('raw', exist_ok=True); os.makedirs('spec', exist_ok=True)
m = hub.load('https://tfhub.dev/google/yamnet/1')
names = [r['display_name'] for r in csv.DictReader(open(m.class_map_path().numpy().decode()))]
OK = {'Rain', 'Raindrop', 'Rain on surface', 'Thunderstorm', 'Thunder', 'Water', 'Drip', 'Stream', 'Waterfall', 'Wind', 'Rustling leaves', 'Silence',
      'White noise', 'Pink noise', 'Static', 'Hiss', 'Environmental noise', 'Inside, small room', 'Outside, rural or natural', 'Outside, urban or manmade',
      'Rumble', 'Splash, splatter', 'Patter', 'Pour', 'Trickle, dribble', 'Gurgling', 'Liquid', 'Noise', 'Sizzle', 'Frying (food)', 'Fire', 'Crackle',
      'Vehicle', 'Wind noise (microphone)', 'Steam', 'Ocean', 'Waves, surf', 'Hubbub, speech noise, speech babble', 'Field recording', 'Mechanical fan', 'Air conditioning', 'Hum', 'Tap', 'Clicking', 'Knock'}
for t in [p for p in PICK if p.strip()]:
    c = {'t': t, 'url': 'https://commons.wikimedia.org/wiki/Special:FilePath/' + urllib.parse.quote(t[5:].replace(' ', '_')), 'lic': '', 'dur': ''}
    f = 'raw/' + ''.join(ch for ch in t[5:] if ch.isalnum())[:40] + os.path.splitext(t)[1]
    time.sleep(3)
    for k in range(5):
        try: open(f, 'wb').write(urllib.request.urlopen(urllib.request.Request(c['url'], headers=UA), timeout=600).read()) if not os.path.exists(f) else None; break
        except Exception as e: time.sleep(10 + 10 * k); err = e
    wav = f + '.16k.wav'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f, '-ac', '1', '-ar', '16000', wav], check=True)
    y, sr = sf.read(wav, dtype='float32')
    sc, _, _ = m(y); sc = sc.numpy()                     # one row per 0.48 s
    bad = {}
    for i, row in enumerate(sc):
        for j in np.argsort(row)[::-1][:3]:
            if row[j] > 0.15 and names[j] not in OK: bad.setdefault(names[j], []).append(round(i * 0.48))
    top = {}
    for row in sc: top[names[row.argmax()]] = top.get(names[row.argmax()], 0) + 1
    # loudness over time (1 s windows) and spikes above the running median
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f, '-ac', '1', '-ar', '44100', f + '.full.wav'], check=True)
    full, fsr = sf.read(f + '.full.wav', dtype='float32', always_2d=True)
    mono = full.mean(1); win = fsr // 2
    rms = np.array([20 * np.log10(np.sqrt(np.mean(mono[i:i + win] ** 2)) + 1e-9) for i in range(0, len(mono) - win, win)])
    pk = np.array([20 * np.log10(np.max(np.abs(mono[i:i + win])) + 1e-9) for i in range(0, len(mono) - win, win)])
    med = np.median(rms); spikes = [round(i / 2) for i in np.where(pk - med > 22)[0]]
    info = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=sample_rate,channels,bit_rate,codec_name', '-of', 'csv=p=0', f], capture_output=True, text=True).stdout.strip()
    print(f"\n=== {t}\n    {len(mono)/fsr:.0f} s · {info} · median {med:.1f} dB, quietest10% {np.percentile(rms,10):.1f}, loudest10% {np.percentile(rms,90):.1f}")
    print('    mostly:', ', '.join(f'{k} {round(100*v/len(sc))}%' for k, v in sorted(top.items(), key=lambda x: -x[1])[:5]))
    print('    spikes (s):', spikes[:40], f'({len(spikes)} total)')
    for k, v in sorted(bad.items(), key=lambda x: -len(x[1]))[:10]: print(f'    NOT RAIN {k}: {len(v)}x at {v[:15]}')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f, '-lavfi', 'showspectrumpic=s=1200x300:legend=0:scale=log:fscale=log', f"spec/{c['t'][5:40].replace(' ', '_').replace('/', '_')}.png"])
