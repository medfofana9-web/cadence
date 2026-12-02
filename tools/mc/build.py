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
KHIDR_BY = ['abu-taymiyyah', 'adnaan-menk', 'ali-albarghouthi', 'bilal-assad', 'hatem-al-haj', 'ismail-kamdar', 'majed-mahmoud', 'mohammad-ali-hazratji',
            'mohamad-baajour', 'mohammad-elshinawy', 'mufti-menk', 'muiz-bukhary', 'nadim-bashir', 'nouman-ali-khan', 'riad-ouarzazi', 'shadee-elmasry', 'yasir-qadhi']
KHIDR = re.compile(r"\b(al[- ]?)?(khidr|khadir|khidir|khizr|khidhr|khadhir)\b", re.I)
khidr = []
out, report = [], []
for sp in list(dict.fromkeys(SPEAKERS + KHIDR_BY)):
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
    khidr += [dict(e, speaker=name, art=art) for e in items if KHIDR.search(e['title'])]
    if sp not in SPEAKERS: continue
    pro = [e for e in items if PROPHET.search(e['title']) or any(re.search(r'prophet', c, re.I) for c in e['cats'])]
    if sp == 'shady-alsuleiman':
        add('mc-shady-all', 'All Lectures', items, 'shady', -1)                      # newest first
        if pro: add('mc-shady-prophets', 'Stories of the Prophets', pro, 'prophets')
    elif pro: add('mc-' + sp + '-prophets', 'Stories of the Prophets', pro, 'prophets')
# (Summaries and transcripts are fetched by the app itself: Muslim Central serves them to apps, not to this build server.)
if khidr:   # Musa (AS) and al-Khidr: every lecture on it, all speakers, oldest first
    khidr.sort(key=lambda e: e['date'])
    out.append({'id': 'mc-khidr', 'group': 'khidr', 'title': 'Musa and al-Khidr', 'author': 'All speakers', 'art': khidr[0]['art'],
                'episodes': [{k: v for k, v in e.items() if k not in ('cats',)} for e in khidr]})
json.dump({'built': int(time.time() * 1000), 'series': out}, open('lib/muslimcentral.json', 'w'), separators=(',', ':'))
print('\n'.join(report))
for s in out: print(s['group'], s['id'], len(s['episodes']), s['author'], '|', s['title'], '|', s['episodes'][0]['title'][:70])
