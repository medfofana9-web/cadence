"""Builds lib/muslimcentral.json from Muslim Central's public podcast feeds (rss.muslimcentral.com/<speaker>.rss):
every Stories of the Prophets series (all speakers) and everything by Shaykh Shady Alsuleiman."""
import json, re, time, urllib.request, xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
UA = {'User-Agent': 'FofMusic/1.0 (podcast player; +https://medfofana9-web.github.io/cadence/)'}
IT = '{http://www.itunes.com/dtds/podcast-1.0.dtd}'
SPEAKERS = ['shady-alsuleiman', 'mufti-menk', 'yasir-qadhi', 'abdul-nasir-jangda', 'ali-albarghouthi', 'hasan-ali', 'mohammed-faqih',
            'quran-weekly', 'riad-ouarzazi', 'sulaimaan-ravat', 'yusuf-estes']
def feed(slug):
    for k in range(3):
        try: return urllib.request.urlopen(urllib.request.Request(f'https://rss.muslimcentral.com/{slug}.rss', headers=UA), timeout=90).read()
        except Exception as e: err = e; time.sleep(3 + 5 * k)
    print('feed failed', slug, err); return None
def secs(d):
    s = 0
    for x in re.findall(r'\d+', d or ''): s = s * 60 + int(x)
    return s
def ms(d):
    try: return int(parsedate_to_datetime(d).timestamp() * 1000)
    except Exception: return 0
PROPHET = re.compile(r"\b(stor(y|ies)|lives?) of (the )?prophets?\b|\bprophets?\b.*\b(AS|A\.S|alayhis)\b|\bProphet (Adam|Nuh|Noah|Hud|Salih|Ibrahim|Abraham|Lut|Ismail|Ishaq|Yaqub|Yusuf|Joseph|Ayyub|Shuaib|Musa|Moses|Harun|Dawud|David|Sulayman|Sulaiman|Solomon|Ilyas|Yunus|Jonah|Zakariya|Yahya|Isa|Jesus|Idris|Dhul)", re.I)
out, report = [], []
for sp in SPEAKERS:
    raw = feed(sp)
    if not raw: continue
    ch = ET.fromstring(raw).find('channel')
    name = (ch.findtext('title') or sp).strip(); img = ch.find(IT + 'image'); art = img.get('href') if img is not None else (ch.findtext('image/url') or '')
    items = []
    for it in ch.findall('item'):
        enc = it.find('enclosure'); url = enc.get('url') if enc is not None else ''
        if not url: continue
        title = re.sub(r'\s+', ' ', it.findtext('title') or '').strip()
        cats = [c.text or '' for c in it.findall('category')]
        items.append({'id': 'pod:mc' + re.sub(r'[^a-z0-9]', '', (it.findtext('guid') or url).lower())[-40:], 'title': re.sub(r'^' + re.escape(name) + r'\s*[–-]\s*', '', title),
                      'url': url, 'duration': secs(it.findtext(IT + 'duration')), 'date': ms(it.findtext('pubDate')), 'cats': cats})
    report.append(f'{sp}: {len(items)} episodes; sample cats {items[0]["cats"][:4] if items else None}')
    def add(sid, title, eps, group, order=1):
        eps = sorted(eps, key=lambda e: e['date'] * order)
        if eps: out.append({'id': sid, 'group': group, 'title': title, 'author': name, 'art': art, 'episodes': [{k: v for k, v in e.items() if k != 'cats'} for e in eps]})
    pro = [e for e in items if PROPHET.search(e['title']) or any(re.search(r'prophet', c, re.I) for c in e['cats'])]
    if sp == 'shady-alsuleiman':
        add('mc-shady-all', 'All Lectures', items, 'shady', -1)                      # newest first
        if pro: add('mc-shady-prophets', 'Stories of the Prophets', pro, 'prophets')
    elif pro: add('mc-' + sp + '-prophets', 'Stories of the Prophets', pro, 'prophets')
# Summaries and transcripts Muslim Central publishes for its lectures (fetched once each, kept in lib/mctext/)
import os
os.makedirs('lib/mctext', exist_ok=True)
def get_text(u):
    try: return urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60).read().decode('utf-8', 'replace')
    except Exception as e: return None if getattr(e, 'code', 0) == 404 else ''
def cues(srt):
    out = []
    for block in re.split(r'\n\s*\n', srt.replace('\r', '')):
        m = re.search(r'(\d+):(\d+):(\d+)[,.](\d+)\s*-->', block)
        if not m: continue
        txt = ' '.join(l.strip() for l in block.split('\n')[block.split('\n').index(next(l for l in block.split('\n') if '-->' in l)) + 1:] if l.strip())
        if txt: out.append([((int(m[1]) * 60 + int(m[2])) * 60 + int(m[3])) * 1000 + int(m[4][:3].ljust(3, '0')), txt])
    lines, cur = [], None   # join short cues into sentences, so the transcript reads like text
    for ms, t in out:
        if cur and not re.search(r'[.!?]["”’]?$', cur[1]) and len(cur[1]) < 240: cur[1] += ' ' + t
        else: cur = [ms, t]; lines.append(cur)
    return lines
fetched = skipped = 0
for sr in out:
    for e in sr['episodes']:
        f = f"lib/mctext/{e['id'][4:]}.json"
        if os.path.exists(f): e['tx'] = 1; continue
        if fetched >= int(os.environ.get('MC_TEXT_MAX', '700')): skipped += 1; continue
        base = re.sub(r'^https://podcasts\.muslimcentral\.com/', '', e['url']).rsplit('.', 1)[0]
        sm = get_text(f'https://summaries.muslimcentral.com/{base}.txt'); tx = get_text(f'https://text.muslimcentral.com/{base}.srt'); fetched += 1
        lines = cues(tx) if tx else []
        if (sm and sm.strip()) or lines:
            json.dump({'sum': (sm or '').strip(), 'tx': lines}, open(f, 'w'), separators=(',', ':'), ensure_ascii=False); e['tx'] = 1
        if fetched % 50 == 0: print('text', fetched, flush=True)
print('text fetched', fetched, 'skipped for next run', skipped, 'with text', sum(1 for sr in out for e in sr['episodes'] if e.get('tx')))
json.dump({'built': int(time.time() * 1000), 'series': out}, open('lib/muslimcentral.json', 'w'), separators=(',', ':'))
print('\n'.join(report))
for s in out: print(s['group'], s['id'], len(s['episodes']), s['author'], '|', s['title'], '|', s['episodes'][0]['title'][:70])
