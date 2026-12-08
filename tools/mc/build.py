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
QURAN_STORY = re.compile(r'^stories from the quran|people of the garden', re.I)   # Shaykh Shady's 2020 Quran stories series
NOT_REMINDER = re.compile(r'donat|appeal|fundrais|charity drive|#\s*\d|\b(day|part|episode|ep|lesson|session)\s*\d', re.I)   # ads and parts of longer series
KHIDR_BY = ['abu-taymiyyah', 'adnaan-menk', 'ali-albarghouthi', 'bilal-assad', 'hatem-al-haj', 'ismail-kamdar', 'majed-mahmoud', 'mohammad-ali-hazratji',
            'mohamad-baajour', 'mohammad-elshinawy', 'mufti-menk', 'muiz-bukhary', 'nadim-bashir', 'nouman-ali-khan', 'riad-ouarzazi', 'shadee-elmasry', 'yasir-qadhi']
KHIDR = re.compile(r"\b(al[- ]?)?(khidr|khadir|khidir|khizr|khidhr|khadhir)\b", re.I)
khidr = []
TOPIC_BY = 'aarij-anwer,abdelrahman-badawy,abdelrahman-murphy,abdul-nasir-jangda,abdul-wahab-saleem,abdullah-hakim-quick,abdur-raheem-mccarthy,abdur-rahman-ibn-yusuf-mangera,abu-bakr-zoud,abu-taubah,abu-taymiyyah,adnaan-menk,adnan-rajeh,adnan-rashid,ahmad-saleem,ahmed-hamed,ahmed-suleman-khatani,ahsan-hanif,akram-nadwi,alaa-elsayed,ali-albarghouthi,ali-hammuda,amar-abdelwali,ammar-alshukry,ammar-shahin,aqeel-mahmood,asim-ayub,asim-khan,assim-al-hakeem,bashar-shala,bilal-assad,bilal-philips,daood-butt,ebrahim-bham,ebrahim-gabriels,faaik-gamieldien,faraz-rabbani,fatima-barkatulla,feiz-mohammad,furhan-zubairi,habib-bobat,hacene-chebbani,haifaa-younis,haitham-al-haddad,hamza-yusuf,hamzah-wald-maqbul,hasan-ali,hisham-abu-yusuf,hosai-mojaddidi,hosam-helal,hussain-kamani,ibraheem-menk,ibrahim-nuhu,ikram-sanaullah,ismail-kamdar,jamal-badawi,kamal-el-mekki,kamil-ahmad,karim-abuzaid,majed-mahmoud,marwa-assar,maryam-amir,mirza-yawar-baig,mohamad-baajour,mohammad-ali-hazratji,mohammad-elshinawy,mohammad-qutub,mohammed-faqih,moutasem-al-hameedy,mufti-menk,muhammad-abdul-jabbar,muhammad-alshareef,muhammad-salah,muhammad-west,muiz-bukhary,murtaza-khan,musleh-khan,mustafa-khattab,nadim-bashir,navaid-aziz,nouman-ali-khan,numan-attique,omar-suleiman,omer-el-hamdoon,quran-weekly,rasul-suluki,reda-bedeir,riad-ouarzazi,riyad-nadwi,riyadul-haqq,said-rageah,sajid-ahmed-umar,samih-jad,shadee-elmasry,shady-alsuleiman,sikander-hashmi,subboor-ahmad,suhaib-webb,sulaimaan-ravat,sulaiman-moola,sulayman-van-ael,suleiman-hani,taha-karaan,tahir-wyatt,taimiyyah-zubair,tawfique-chowdhury,the-deen-show,tim-humble,tom-facchine,wahaj-tarin,waleed-basyouni,waseem-hendricks,wasim-kempson,yahya-ibrahim,yaser-birjas,yasir-qadhi,yasmin-mogahed,yusha-evans,zahir-mahmood,zaid-shakir,zakaullah-saleem,zakir-naik,zaynab-ansari,zia-sheikh'.split(',')
TOPICS = {   # topic: (shelf title, what counts)
    'sahaba': ('Stories of the Sahaba', re.compile(r"\b(sahab(a|ah|i|iyyat|iyat)|companions? of the prophet|the firsts|lives of the companions|stories of the companions)\b", re.I)),
    'jinn': ('The World of the Jinn', re.compile(r"\b(jinn?s?|djinn|jinnat)\b", re.I)),
    'judgement': ('The Day of Judgement', re.compile(r"\b(day of judg(e)?ment|qiyam(ah|a)|yawm ?al[- ]?qiyam|day of resurrection|the resurrection|signs of the (last )?(day|hour)|the hereafter)\b", re.I)),
}
topic = {k: {} for k in TOPICS}
out, report = [], []
for sp in list(dict.fromkeys(SPEAKERS + KHIDR_BY + TOPIC_BY)):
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
    for k, (_, rx) in TOPICS.items():
        m = [dict(e, speaker=name, art=art) for e in items if rx.search(e['title'])]
        if m: topic[k][sp] = (name, art, m)
    if sp not in SPEAKERS: continue
    pro = [e for e in items if PROPHET.search(e['title']) or any(re.search(r'prophet', c, re.I) for c in e['cats'])]
    if sp == 'mufti-menk':   # his short reminders: 10 minutes or less, newest first
        add('mc-menk-short', 'Short Reminders', [e for e in items if 0 < e['duration'] <= 600 and not NOT_REMINDER.search(e['title'])], 'menk', -1)
    if sp == 'shady-alsuleiman':
        add('mc-shady-all', 'All Lectures', items, 'shady', -1)                      # newest first
        if pro: add('mc-shady-prophets', 'Stories of the Prophets', pro, 'prophets')
        add('mc-shady-quran-stories', 'Stories from the Quran', [e for e in items if QURAN_STORY.search(e['title'])], 'shady')   # oldest first
    elif pro: add('mc-' + sp + '-prophets', 'Stories of the Prophets', pro, 'prophets')
# (Summaries and transcripts are fetched by the app itself: Muslim Central serves them to apps, not to this build server.)
if khidr:   # Musa (AS) and al-Khidr: every lecture on it, all speakers, oldest first
    khidr.sort(key=lambda e: e['date'])
    out.append({'id': 'mc-khidr', 'group': 'khidr', 'title': 'Musa and al-Khidr', 'author': 'All speakers', 'art': khidr[0]['art'],
                'episodes': [{k: v for k, v in e.items() if k not in ('cats',)} for e in khidr]})
for k, (shelf, _) in TOPICS.items():   # a tile per speaker with 4 or more lectures, the rest together
    rest = []
    for sp, (name, art, m) in sorted(topic[k].items(), key=lambda x: -len(x[1][2])):
        if len(m) >= 4: out.append({'id': f'mc-{k}-{sp}', 'group': k, 'shelf': shelf, 'title': name, 'author': name, 'art': art,
                                    'episodes': [{x: v for x, v in e.items() if x not in ('cats', 'speaker', 'art')} for e in sorted(m, key=lambda e: e['date'])]})
        else: rest += m
    if rest:
        rest.sort(key=lambda e: e['date'])
        out.append({'id': f'mc-{k}-more', 'group': k, 'shelf': shelf, 'title': 'More speakers', 'author': 'Various speakers', 'art': rest[0]['art'],
                    'episodes': [{x: v for x, v in e.items() if x != 'cats'} for e in rest]})
json.dump({'built': int(time.time() * 1000), 'series': out}, open('lib/muslimcentral.json', 'w'), separators=(',', ':'))
print('\n'.join(report))
for s in out: print(s['group'], s['id'], len(s['episodes']), s['author'], '|', s['title'], '|', s['episodes'][0]['title'][:70])
