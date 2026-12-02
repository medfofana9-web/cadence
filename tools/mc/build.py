"""Builds lib/muslimcentral.json: the Muslim Central series Fof Music shows in Audiobooks.
Every Stories of the Prophets series on Muslim Central (all speakers), and everything by Shaykh Shady Alsuleiman."""
import json, re, urllib.request, time
from email.utils import parsedate_to_datetime
CORE = 'https://data.muslimcentral.com/core'; AUDIO = 'https://podcasts.muslimcentral.com/'
def get(u):
    for k in range(4):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'FofMusic/1.0'}), timeout=60))
        except Exception as e: err = e; time.sleep(2 + k * 3)
    raise err
def secs(d):
    p = [int(x) for x in re.findall(r'\d+', d or '')]; s = 0
    for x in p: s = s * 60 + x
    return s
def ms(d):
    try: return int(parsedate_to_datetime(d).timestamp() * 1000)
    except Exception: return 0
def art(cat):
    for u in (f'https://artwork.muslimcentral.com/{cat}.jpg', f'https://artwork.muslimcentral.com/{cat}.png', f'https://artwork.muslimcentral.com/{cat}-600x600.jpg'):
        try:
            r = urllib.request.urlopen(urllib.request.Request(u, method='HEAD', headers={'User-Agent': 'FofMusic/1.0'}), timeout=30)
            if r.status == 200: return u
        except Exception: pass
    return ''
def speaker_of(title, cat):
    t = re.split(r'\s+[–-]\s+', title)[0].strip()
    return t if len(t) < 40 else cat.replace('-', ' ').title()
def eps(items, sid, album, speaker, pic):
    out = []
    for it in items:
        if not it.get('url'): continue
        out.append({'id': 'pod:mc' + re.sub(r'[^a-z0-9]', '', it['link'].lower())[-48:], 'title': it['title'].strip(), 'url': AUDIO + it['url'], 'duration': secs(it.get('duration')), 'date': ms(it.get('pubDate'))})
    out.sort(key=lambda e: e['date'])                 # in the order they were given, first lecture first
    return out
tags = get(f'{CORE}/tags.json'); cats = {c['slug']: c for c in get(f'{CORE}/categories.json')}
PROPHETS = re.compile(r'(stories|lives) of (the )?prophets|stories-of-prophets', re.I)
pick = [t for t in tags if PROPHETS.search(t['slug'] + ' ' + t['name'])]
menk = next((t for t in tags if t['slug'] == 'mufti-ismail-menk-ramadan-2011'), None)
if menk:
    j = get(f"{CORE}/tags/{menk['slug']}.json")
    if sum('prophet' in i['title'].lower() for i in j['items']) >= len(j['items']) // 2: pick.append(dict(menk, name='Mufti Menk – Stories of the Prophets', _j=j))
shady = [t for t in tags if t['slug'].startswith('shady-alsuleiman')]
out, arts = [], {}
def series(t, group):
    j = t.get('_j') or get(f"{CORE}/tags/{t['slug']}.json")
    cat = t.get('linked_category_slug') or t['slug'].split('-')[0]
    if cat not in arts: arts[cat] = art(cat)
    name = re.sub(r'\s+', ' ', t['name'].replace('&amp;', '&')).strip()
    sp = cats.get(cat, {}).get('name') or speaker_of(name, cat)
    title = re.sub(r'^' + re.escape(sp) + r'\s*[–-]\s*', '', name).strip() or name
    e = eps(j['items'], 'mc-' + t['slug'], title, sp, arts[cat])
    if e: out.append({'id': 'mc-' + t['slug'], 'group': group, 'title': title, 'author': sp, 'art': arts[cat], 'episodes': e})
for t in pick: series(t, 'prophets')
for t in shady:
    if not any(s['id'] == 'mc-' + t['slug'] for s in out): series(t, 'shady')
c = get(f'{CORE}/categories/shady-alsuleiman.json'); arts.setdefault('shady-alsuleiman', art('shady-alsuleiman'))
out.append({'id': 'mc-shady-alsuleiman-all', 'group': 'shady', 'title': 'All Lectures', 'author': cats.get('shady-alsuleiman', {}).get('name', 'Shady Alsuleiman'),
            'art': arts['shady-alsuleiman'], 'episodes': list(reversed(eps(c.get('items', []), '', '', '', '')))})   # newest first
json.dump({'built': int(time.time() * 1000), 'series': out}, open('lib/muslimcentral.json', 'w'), separators=(',', ':'))
for s in out: print(s['group'], s['id'], len(s['episodes']), s['author'], '|', s['title'], '|', bool(s['art']))
