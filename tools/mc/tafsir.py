"""Builds lib/mctafsir.json: every tafsir lecture on Muslim Central, grouped by surah, then by speaker.
Reads the same public podcast feeds as build.py (rss.muslimcentral.com/<speaker>.rss)."""
import json, re, time, urllib.request, xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
UA = {'User-Agent': 'FofMusic/1.0 (podcast player; +https://medfofana9-web.github.io/cadence/)'}
IT = '{http://www.itunes.com/dtds/podcast-1.0.dtd}'
SPEAKERS = open('tools/mc/tafsir-speakers.txt').read().split()
# surah number: names as speakers spell them (no "al-", no spaces or apostrophes)
NAMES = {1: 'fatiha fatihah faatiha', 2: 'baqara baqarah baqrah', 3: 'imran imraan aliimran', 4: 'nisa nisaa', 5: 'maida maidah maaidah', 6: 'anam anaam',
 7: 'araf araaf', 8: 'anfal anfaal', 9: 'tawba tawbah taubah tauba', 10: 'yunus yoonus', 11: 'hud hood', 12: 'yusuf yousuf yoosuf', 13: 'rad raad',
 14: 'ibrahim ibraheem', 15: 'hijr', 16: 'nahl', 17: 'isra israa bani israil', 18: 'kahf kahaf', 19: 'maryam mariam', 20: 'taha taaha', 21: 'anbiya anbiyaa',
 22: 'hajj', 23: 'muminun muminoon mominun', 24: 'nur noor', 25: 'furqan furqaan', 26: 'shuara shuaraa', 27: 'naml', 28: 'qasas', 29: 'ankabut ankaboot',
 30: 'rum room', 31: 'luqman luqmaan', 32: 'sajdah sajda', 33: 'ahzab ahzaab', 34: 'saba', 35: 'fatir faatir', 36: 'yasin yaseen yaasin', 37: 'saffat saaffaat',
 38: 'sad saad', 39: 'zumar', 40: 'ghafir ghaafir', 41: 'fussilat', 42: 'shura shoora', 43: 'zukhruf', 44: 'dukhan dukhaan', 45: 'jathiya jathiyah jaathiyah',
 46: 'ahqaf ahqaaf', 47: 'muhammad', 48: 'fath', 49: 'hujurat hujuraat', 50: 'qaf qaaf', 51: 'dhariyat dhariyaat thariyat', 52: 'tur toor', 53: 'najm',
 54: 'qamar', 55: 'rahman rahmaan', 56: 'waqiah waqia waaqiah', 57: 'hadid hadeed', 58: 'mujadila mujadilah mujaadilah', 59: 'hashr', 60: 'mumtahina mumtahanah mumtahinah',
 61: 'saff', 62: 'jumuah jumua jumah jumuaa', 63: 'munafiqun munafiqoon', 64: 'taghabun', 65: 'talaq talaaq', 66: 'tahrim tahreem', 67: 'mulk', 68: 'qalam',
 69: 'haqqah haaqqah haqqa', 70: 'maarij maarij', 71: 'nuh nooh', 72: 'jinn', 73: 'muzzammil muzammil', 74: 'muddaththir muddathir mudathir muddassir', 75: 'qiyamah qiyama',
 76: 'insan insaan dahr', 77: 'mursalat mursalaat', 78: 'naba', 79: 'naziat naaziat naziaat', 80: 'abasa', 81: 'takwir takweer', 82: 'infitar', 83: 'mutaffifin mutaffifeen',
 84: 'inshiqaq', 85: 'buruj burooj', 86: 'tariq taariq', 87: 'ala aala', 88: 'ghashiyah ghashiya', 89: 'fajr', 90: 'balad', 91: 'shams', 92: 'layl lail',
 93: 'duha dhuha', 94: 'sharh inshirah', 95: 'tin teen', 96: 'alaq', 97: 'qadr', 98: 'bayyinah bayyina', 99: 'zalzalah zilzal zalzala', 100: 'adiyat aadiyat',
 101: 'qariah qaariah', 102: 'takathur takaathur', 103: 'asr', 104: 'humazah humaza', 105: 'fil feel', 106: 'quraysh quraish', 107: 'maun maaun', 108: 'kawthar kauthar',
 109: 'kafirun kafiroon kaafiroon', 110: 'nasr', 111: 'masad lahab', 112: 'ikhlas ikhlaas', 113: 'falaq', 114: 'nas naas'}
fold = lambda t: re.sub(r"[^a-z ]", '', re.sub(r"[-'’`ʿʾ]", '', t.lower().replace('ā', 'a').replace('ī', 'i').replace('ū', 'u')))
NAME = {}
for n, v in NAMES.items():
    for w in v.split(): NAME[w] = n
names = sorted(NAME, key=len, reverse=True)
# "Surah Al-Kahf", "Surat al Mulk", "Tafsir of Al-Baqarah", "Tafseer Yasin"
LEAD = r'(?:surah?|surat|soorah?|sura|tafs(?:ee|i)r(?: of)?(?: surah?)?|tafseer(?: of)?(?: surah?)?)'
RX = re.compile(r'\b' + LEAD + r'\s+(?:al|an|ar|as|ash|at|ad|adh|az|ath)?\s*(' + '|'.join(names) + r')\b')
TAF = re.compile(r'\btafs(ee|i)r\b|\btafseer\b|juz\s*amm?a|deeper look|\bsurah?\b|\bsurat\b', re.I)
def surah_of(title):
    m = RX.search(fold(title)); return NAME[m.group(1)] if m else 0
def secs(d):
    s = 0
    for x in re.findall(r'\d+', d or ''): s = s * 60 + int(x)
    return s
def ms(d):
    try: return int(parsedate_to_datetime(d).timestamp() * 1000)
    except Exception: return 0
by = {}
for sp in SPEAKERS:
    try: raw = urllib.request.urlopen(urllib.request.Request(f'https://rss.muslimcentral.com/{sp}.rss', headers=UA), timeout=90).read()
    except Exception as e: print('feed failed', sp, e); continue
    ch = ET.fromstring(raw).find('channel'); name = (ch.findtext('title') or sp).strip(); img = ch.find(IT + 'image'); art = img.get('href') if img is not None else ''
    for it in ch.findall('item'):
        enc = it.find('enclosure'); url = enc.get('url') if enc is not None else ''
        title = re.sub(r'\s+', ' ', it.findtext('title') or '').strip()
        if not url or not TAF.search(title): continue
        n = surah_of(title)
        if not n: continue
        e = {'id': 'pod:mc' + re.sub(r'[^a-z0-9]', '', (it.findtext('guid') or url).lower())[-40:], 'title': re.sub(r'^' + re.escape(name) + r'\s*[–-]\s*', '', title),
             'url': url, 'duration': secs(it.findtext(IT + 'duration')), 'date': ms(it.findtext('pubDate'))}
        g = by.setdefault(n, {}).setdefault(sp, {'speaker': name, 'art': art, 'episodes': []}); g['episodes'].append(e)
out = {}
for n, sps in by.items():
    rows = []
    for sp, g in sps.items():
        g['episodes'].sort(key=lambda e: e['date']); g['id'] = f'mc-taf-{n}-{sp}'; rows.append(g)
    rows.sort(key=lambda g: (-len(g['episodes']), g['speaker']))   # fullest tafsir first
    out[n] = rows
json.dump({'built': int(time.time() * 1000), 'surahs': out}, open('lib/mctafsir.json', 'w'), separators=(',', ':'))
tot = sum(len(g['episodes']) for r in out.values() for g in r)
print('surahs', len(out), 'lectures', tot)
for n in sorted(out, key=int)[:120]: print(n, len(out[n]), sum(len(g['episodes']) for g in out[n]), '|', ', '.join(f"{g['speaker']} {len(g['episodes'])}" for g in out[n][:3]))
