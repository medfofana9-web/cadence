"""Lists openly licensed rain recordings on Wikimedia Commons (license, length, format) so the best ones can be picked."""
import json, time, urllib.request, urllib.parse, urllib.error
UA = {'User-Agent': 'FofMusicSleepSounds/1.0 (https://medfofana9-web.github.io/cadence/) python-urllib'}
API = 'https://commons.wikimedia.org/w/api.php?'
def get(p):
    for k in range(6):
        try:
            time.sleep(1.5)
            return json.load(urllib.request.urlopen(urllib.request.Request(API + urllib.parse.urlencode({**p, 'format': 'json', 'maxlag': 5}), headers=UA), timeout=60))
        except urllib.error.HTTPError as e:
            if e.code != 429: raise
            time.sleep(int(e.headers.get('retry-after') or 10) + 5 * k)
    raise RuntimeError('rate limited')
titles = set()
for cat in ['Category:Sounds of rain', 'Category:Audio files of rain', 'Category:Sounds of thunder', 'Category:Rain sounds', 'Category:Sounds of thunderstorms', 'Category:Ambient sounds of rain']:
    try:
        r = get({'action': 'query', 'list': 'categorymembers', 'cmtitle': cat, 'cmtype': 'file', 'cmlimit': 500})
        titles |= {m['title'] for m in r['query']['categorymembers']}
    except Exception as e: print('cat fail', cat, e)
for q in ['rain filetype:audio', 'rainfall filetype:audio', 'thunderstorm filetype:audio', 'rain roof filetype:audio', 'rain forest filetype:audio', 'heavy rain filetype:audio', 'light rain filetype:audio']:
    r = get({'action': 'query', 'list': 'search', 'srsearch': q, 'srnamespace': 6, 'srlimit': 100})
    titles |= {m['title'] for m in r['query']['search']}
titles = sorted(titles); out = []
for i in range(0, len(titles), 40):
    r = get({'action': 'query', 'titles': '|'.join(titles[i:i+40]), 'prop': 'imageinfo', 'iiprop': 'url|size|mime|extmetadata|metadata'})
    for p in r['query']['pages'].values():
        ii = (p.get('imageinfo') or [{}])[0]; md = ii.get('extmetadata', {})
        lic = md.get('LicenseShortName', {}).get('value', '')
        dur = ii.get('duration') or next((m['value'] for m in ii.get('metadata') or [] if m.get('name') == 'length'), 0)
        out.append({'t': p['title'], 'lic': lic, 'dur': round(float(dur or 0)), 'mime': ii.get('mime'), 'mb': round((ii.get('size') or 0) / 1e6, 1), 'url': ii.get('url')})
out = [o for o in out if (o['mime'] or '').startswith(('audio', 'application/ogg', 'video/webm')) or o['t'].lower().endswith(('.ogg', '.oga', '.flac', '.wav', '.mp3', '.opus'))]
out.sort(key=lambda o: -o['dur'])
for o in out: print(f"{o['dur']:>6}s {o['mb']:>6}MB {o['lic'][:18]:<18} {o['mime']:<18} {o['t']}")
json.dump(out, open('tools/sleep/candidates.json', 'w'), indent=1)
