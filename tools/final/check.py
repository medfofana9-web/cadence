# The listener: transcribes each preview and checks it against the passage — missed or extra words, repeats, pauses, pitch movement.
import sys, re, json, glob, numpy as np, librosa
from faster_whisper import WhisperModel
W = WhisperModel('small.en', device='cpu', compute_type='int8')
ref = open('tools/final/passage.txt').read()
norm = lambda t: re.sub(r'[^a-z ]', ' ', t.lower().replace('-', ' ')).split()
R = norm(ref)
def wer(h):
    import difflib
    sm = difflib.SequenceMatcher(None, R, h, autojunk=False); ops = [o for o in sm.get_opcodes() if o[0] != 'equal']
    return sum(max(i2 - i1, j2 - j1) for _, i1, i2, j1, j2 in ops) / len(R), [(t, ' '.join(R[i1:i2]), ' '.join(h[j1:j2])) for t, i1, i2, j1, j2 in ops]
rep = {}
for f in sorted(glob.glob('out/*.mp3')):
    segs, info = W.transcribe(f, word_timestamps=True, beam_size=5, initial_prompt='Yunus, Allah, Nineveh, Quran.')
    words = [w for s in segs for w in s.words]; text = ' '.join(w.word.strip() for w in words); h = norm(text)
    e, diffs = wer(h)
    rr = [' '.join(h[i:i + 4]) for i in range(len(h) - 3)]; rpt = sorted({g for g in rr if rr.count(g) > 1 and ref.lower().count(g) < rr.count(g)})
    gaps = [round(b.start - a.end, 2) for a, b in zip(words, words[1:])]
    y, sr = librosa.load(f, sr=16000); f0, _, _ = librosa.pyin(y, fmin=60, fmax=300, sr=sr, frame_length=1024, hop_length=160); v = f0[~np.isnan(f0)]
    st = 12 * np.log2(v / np.median(v))
    rep[f.split('/')[-1]] = {'seconds': round(len(y) / sr, 1), 'wpm': round(len(h) / (len(y) / sr / 60)), 'word_errors_pct': round(e * 100, 1), 'differences': diffs,
        'repeated_phrases': rpt, 'pauses_over_1.5s': sum(g > 1.5 for g in gaps), 'longest_pause': max(gaps) if gaps else 0, 'choppy_gaps_mid_sentence': sum(.45 < g < 1.5 for g, a in zip(gaps, words) if not re.search(r'[.!?,:;"]$', a.word.strip())),
        'pitch_range_semitones': round(float(np.percentile(st, 95) - np.percentile(st, 5)), 1), 'heard': text}
json.dump(rep, open('out/report.json', 'w'), indent=1, default=float); print(json.dumps({k: {x: y for x, y in v.items() if x not in ('heard', 'differences')} for k, v in rep.items()}, indent=1, default=float))
