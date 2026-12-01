# Gets a clean ~20 s stretch of a LibriVox reader's own voice (public domain recordings) to use as the narrator voice.
import os, sys, json, re, subprocess, urllib.request, urllib.parse, random
name = sys.argv[1]
q = f'collection:librivoxaudio AND description:"read by {name}"'
u = 'https://archive.org/advancedsearch.php?' + urllib.parse.urlencode({'q': q, 'fl[]': 'identifier', 'rows': 40, 'output': 'json', 'sort[]': 'downloads desc'})
ids = [d['identifier'] for d in json.load(urllib.request.urlopen(u, timeout=60))['response']['docs']]
print(name, len(ids), ids[:5], flush=True)
skip = int(os.environ.get('PICK', '0'))
for ident in ids:
    meta = json.load(urllib.request.urlopen(f'https://archive.org/metadata/{ident}', timeout=60))
    desc = re.sub('<[^>]+>', ' ', str(meta.get('metadata', {}).get('description', '')))
    if re.search(r'various|group|multiple readers', desc, re.I): continue   # solo readings only
    mp3 = sorted(f['name'] for f in meta['files'] if f['name'].endswith('_64kb.mp3'))
    if len(mp3) < 2: continue
    if skip > 0: skip -= 1; continue
    f = mp3[min(2, len(mp3) - 1)]; src = f'https://archive.org/download/{ident}/{urllib.parse.quote(f)}'
    subprocess.run(['curl', '-sL', '-o', '/tmp/src.mp3', src], check=True)
    # skip the LibriVox opening announcement; take 20 s from a couple of minutes in, loudness-matched
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-ss', os.environ.get('SS', '150'), '-t', os.environ.get('T', '20'), '-i', '/tmp/src.mp3', '-ac', '1', '-ar', '24000', '-af', 'highpass=f=60,loudnorm=I=-20', sys.argv[2]], check=True)
    print('ref from', ident, f, flush=True); break
