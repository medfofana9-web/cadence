# Fof Music audiobook narrator: turns an EPUB or PDF into chapter MP3s, tagged so Fof Music files them under Audiobooks.
# Usage: python narrate.py BOOK OUTDIR [--engine chatterbox|kokoro] [--voice NAME] [--limit-words N]
# Prints one JSON line per step ({"step":..}) so the Mac app can show progress. Safe to stop and restart: finished chapters are kept.
import argparse, json, os, re, subprocess, sys, tempfile, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import epub_text


NOTE = os.path.expanduser('~/Music/Fof Music Books/.narrator-log.txt')   # a plain log next to the books, easy to check
def note(m):
    try:
        with open(NOTE, 'a') as f: f.write(time.strftime('%Y-%m-%d %H:%M:%S ') + str(m)[:3000] + '\n')
    except Exception: pass


def say(**k):
    print(json.dumps(k), flush=True)
    if k.get('step') != 'skip': note(json.dumps(k))


def safe(s): return re.sub(r'[\\/:*?"<>|]+', '', s).strip()[:80] or 'Untitled'


def sentences(text, limit):
    """Paragraphs -> speakable chunks. Each chunk keeps whole sentences and stays under `limit` characters."""
    for para in text.split('\n'):
        para = para.strip()
        if not para: continue
        parts = re.split(r'(?<=[.!?…”"])\s+(?=[A-Z“"‘(])', para)
        buf = ''
        for s in parts:
            while len(s) > limit:                     # very long sentence: break at a comma or semicolon
                cut = max(s.rfind(', ', 0, limit), s.rfind('; ', 0, limit), s.rfind(' — ', 0, limit))
                cut = cut if cut > limit // 3 else s.rfind(' ', 0, limit)
                if buf: yield buf, False; buf = ''
                yield s[:cut + 1].strip(), False; s = s[cut + 1:].strip()
            if buf: yield buf, False
            buf = s.strip()
        if buf: yield buf, True                      # True = end of paragraph (longer pause)


# The "director": prepares text the way a narrator would read it, with pronunciations, numbers and pauses.
ROMAN = {'I': 1, 'II': 2, 'III': 3, 'IV': 4, 'V': 5, 'VI': 6, 'VII': 7, 'VIII': 8, 'IX': 9, 'X': 10, 'XI': 11, 'XII': 12, 'XIII': 13, 'XIV': 14, 'XV': 15, 'XVI': 16, 'XVII': 17, 'XVIII': 18}
ORD = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth', 'Eleventh', 'Twelfth', 'Thirteenth', 'Fourteenth', 'Fifteenth', 'Sixteenth', 'Seventeenth', 'Eighteenth']
ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split()
TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
def words(n):
    if n < 20: return ONES[n]
    if n < 100: return TENS[n // 10] + ('-' + ONES[n % 10] if n % 10 else '')
    if n < 1000: return ONES[n // 100] + ' hundred' + (' ' + words(n % 100) if n % 100 else '')
    return str(n)
def year(n):
    if 1100 <= n <= 1999 or 2010 <= n <= 2099: return words(n // 100) + ' ' + (('oh ' + ONES[n % 100]) if 0 < n % 100 < 10 else words(n % 100) if n % 100 else 'hundred')
    if 2000 <= n <= 2009: return 'two thousand' + (' ' + ONES[n % 10] if n % 10 else '')
    return str(n)
FIX = {r'\bMr\.': 'Mister', r'\bMrs\.': 'Missus', r'\bDr\.': 'Doctor', r'\bSt\. (?=[A-Z])': 'Saint ', r'\be\.g\.': 'for example', r'\bi\.e\.': 'that is',
       r'\betc\.': 'et cetera', r'\bvs\.?': 'versus', r'&': ' and ', r'%': ' percent', r'\bB\.C\.': 'B.C.', r'\bA\.D\.': 'A.D.'}
def direct(t):
    t = re.sub(r'\b([A-Z][a-z]+) (X{0,3}(?:IX|IV|V?I{0,3}))\b', lambda m: f'{m.group(1)} the {ORD[ROMAN[m.group(2)]]}' if m.group(2) in ROMAN and m.group(1) in KINGS else m.group(0), t)
    t = re.sub(r'\b(Law|Chapter|Part|Book|Rule|Lesson|Step) (\d{1,3})\b', lambda m: f'{m.group(1)} {words(int(m.group(2))).title()}', t)
    t = re.sub(r'\b(1[1-9]\d\d|20\d\d)s\b', lambda m: re.sub(r'y$', 'ie', year(int(m.group(1)))) + 's', t)
    t = re.sub(r'\b(in|of|by|since|until|from|to|year|around|circa|c\.) (1[1-9]\d\d|20\d\d)\b', lambda m: f'{m.group(1)} {year(int(m.group(2)))}', t)
    for k, v in FIX.items(): t = re.sub(k, v, t)
    t = re.sub(r'\s*[—–]\s*', ', ', t)                # dashes read as a short breath
    t = re.sub(r'\s*\.\.\.\s*|…', '... ', t)            # ellipses: a held pause
    t = re.sub(r'\b([Ff])\*ck', r'\1uck', t); t = re.sub(r'\b([Ss])h\*t', r'\1hit', t)
    t = re.sub(r'[\[\]{}*_#<>|~^]', '', t)
    return re.sub(r'[ \t]+', ' ', t).strip()
KINGS = {'Louis', 'Henry', 'Charles', 'Elizabeth', 'George', 'Edward', 'William', 'Richard', 'James', 'Philip', 'Frederick', 'Napoleon', 'Pope', 'Peter', 'Ivan', 'Alexander', 'Leo', 'Pius', 'Gregory', 'John', 'Mary', 'Catherine', 'Ferdinand', 'Francis'}

# How Arabic and Islamic names are said: misaki/Kokoro phonemes, so the narrator says them the way a Muslim reader would
# (e.g. Umar is OO-mar, not YOO-mer; Allah is al-LAH). Kokoro reads [word](/phonemes/) exactly as written.
SAY = {
    'Allah': 'əlˈɑ', 'Allaah': 'əlˈɑ', 'Muhammad': 'mʊhˈæməd', 'Quran': 'kʊɹˈɑn', "Qur'an": 'kʊɹˈɑn', 'Koran': 'kʊɹˈɑn', 'Quranic': 'kʊɹˈɑnɪk',
    'Umar': 'ˈʊmɑɹ', 'Uthman': 'ʊθmˈɑn', 'Ali': 'ˈɑli', 'Abu': 'ˈɑbu', 'Bakr': 'bˈɑkəɹ', 'Abdullah': 'ˌɑbdʊlˈɑ', 'Abdul': 'ˈɑbdʊl',
    'Abdur-Rahman': 'ˌɑbdʊɹɹɑhmˈɑn', 'Abbas': 'ɑbˈɑs', 'Amr': 'ˈɑmɹ', 'Hurairah': 'hʊɹˈAɹɑ', 'Hurayrah': 'hʊɹˈAɹɑ', 'Aishah': 'ɑˈiʃə',
    'Aisha': 'ɑˈiʃə', 'Khadijah': 'kɑdˈiʤə', 'Fatimah': 'fˈɑtɪmə', 'Fatima': 'fˈɑtɪmə', 'Zaynab': 'zˈAnæb', 'Umm': 'ˈʊm', 'Hajar': 'hˈɑʤɑɹ',
    'Aminah': 'ˈɑmɪnɑ', 'Musa': 'mˈusɑ', 'Mûsa': 'mˈusɑ', 'Isa': 'ˈisɑ', 'Yusuf': 'jˈusʊf', 'Yunus': 'jˈunʊs', 'Ibrahim': 'ˌɪbɹɑhˈim',
    'Ismail': 'ˌɪsmɑˈil', "Isma'il": 'ˌɪsmɑˈil', 'Ishaq': 'ˌɪsˈhɑk', 'Ishaaq': 'ˌɪsˈhɑk', 'Yaqub': 'jɑkˈub', "Ya'qub": 'jɑkˈub', 'Ayyub': 'ɑjˈub',
    'Dawud': 'dɑwˈud', 'Sulaiman': 'sˌʊlAmˈɑn', 'Sulayman': 'sˌʊlAmˈɑn', 'Luqman': 'lʊkmˈɑn', 'Hud': 'hˈud', 'Salih': 'sˈɑlɪh', 'Shuaib': 'ʃʊˈAb',
    'Nuh': 'nˈuh', 'Idris': 'ɪdɹˈis', 'Harun': 'hɑɹˈun', 'Zakariyah': 'zˌækəɹˈijə', 'Zakariya': 'zˌækəɹˈijə', 'Yahya': 'jˈæhjɑ', 'Iblis': 'ɪblˈis',
    'Hawwa': 'hˈɑwɑ', 'Qarun': 'kɑɹˈun', 'Dhul-Qarnain': 'ðˌʊlkɑɹnˈAn', 'Dhul-Qarnayn': 'ðˌʊlkɑɹnˈAn', 'Dhan-Nun': 'ðˌɑnnˈun', 'Dhul-Kifl': 'ðˌʊlkˈɪfl',
    'Al-Khadir': 'ˌɑlxˈɑðɪɹ', 'Khidr': 'kˈɪðəɹ', 'Makkah': 'mˈɑkə', 'Madinah': 'mədˈinə', 'Quraysh': 'kʊɹˈAʃ', 'Quraish': 'kʊɹˈAʃ',
    'Qurayzah': 'kʊɹˈAzɑ', 'Uhud': 'ʊhˈʊd', 'Badr': 'bˈɑdəɹ', 'Yathrib': 'jˈæθɹɪb', 'Khaybar': 'kˈAbɑɹ', "Ta'if": 'tɑˈif', 'Taif': 'tɑˈif',
    "Ka'bah": 'kˈɑbə', 'Kaaba': 'kˈɑbə', 'Kabah': 'kˈɑbə', "Ka'b": 'kˈɑb', 'Kab': 'kˈɑb', "Sa'd": 'sˈɑd', "Sa'id": 'sɑˈid', 'Uqbah': 'ˈʊkbɑ',
    'Utbah': 'ˈʊtbɑ', 'Ubayy': 'ʊbˈAi', 'Ubaydah': 'ʊbˈAdɑ', 'Umayr': 'ʊmˈAɹ', 'Suhayl': 'sʊhˈAl', 'Suhayb': 'sʊhˈAb', 'Anas': 'ˈænəs',
    'Khalid': 'kˈɑlɪd', 'Khabbab': 'kəbˈɑb', 'Dharr': 'ðˈɑɹ', 'Dardaa': 'dɑɹdˈɑ', 'Musab': 'mˈʊsɑb', "Mus'ab": 'mˈʊsɑb', 'Muttalib': 'mʊtˈɑlɪb',
    'Hashim': 'hˈɑʃɪm', 'Shayatin': 'ʃˌAɑtˈin', 'Hudhayfah': 'hʊðˈAfɑ', 'Thamud': 'θɑmˈud', 'Ghatafan': 'ɡɑtɑfˈɑn', "Rabi'ah": 'ɹɑbˈiɑ',
    'Musaylamah': 'mˌʊsAlˈɑmɑ', 'Sufyan': 'sʊfjˈɑn', 'Talib': 'tˈɑlɪb', 'Talhah': 'tˈɑlhɑ', 'Malik': 'mˈɑlɪk', 'Ansar': 'ɑnsˈɑɹ',
    'Muhajirun': 'mʊhˌɑʤɪɹˈun', 'Thumamah': 'θʊmˈɑmɑ', 'Wahb': 'wˈɑhb', 'Hatim': 'hˈɑtɪm', 'Abraha': 'ˈɑbɹɑhɑ', 'Bukhari': 'bʊkˈɑɹi',
    'Al-Bukhari': 'ˌɑlbʊkˈɑɹi', 'Khattab': 'kɑtˈɑb', 'al-Khattab': 'ˌɑlkɑtˈɑb', 'Sahih': 'sɑhˈih', 'Hadith': 'hɑdˈiθ', 'Ayat': 'ɑjˈæt',
    'Surah': 'sˈuɹɑ', 'Salat': 'sɑlˈɑt', 'Zakat': 'zɑkˈæt', 'Ramadan': 'ɹˌɑmɑdˈɑn', 'Jannah': 'ʤˈænnɑ', 'Jahannam': 'ʤɑhˈænnəm',
    'Insha\'Allah': 'ˌɪnʃɑəlˈɑ', 'Alhamdulillah': 'ˌɑlhæmdʊlɪlˈɑ', 'Bismillah': 'bˌɪsmɪlˈɑ', 'Ibn': 'ˈɪbn', 'Bint': 'bˈɪnt',
}
_SAY = re.compile(r"(?<![\w\[])['‘ʿ]?(" + '|'.join(sorted(map(re.escape, SAY), key=len, reverse=True)) + r")(['’]s)?(?![\w\]])")
def _say(m):
    ph = SAY[m.group(1)]
    if m.group(2): return f'[{m.group(1)}{m.group(2)}](/{ph}{"s" if ph[-1] in "ptkfθ" else "z"}/)'
    return f'[{m.group(1)}](/{ph}/)'
HONOR = re.compile(r'\s*(?:ﷺ|\((?:pbuh|PBUH|p\.b\.u\.h\.?|saw|SAW|s\.a\.w\.?|saws|SAWS|AS|as)\))')
def islamic(t):
    t = HONOR.sub(', peace be upon him,', t)
    t = re.sub(r'[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF][\u0600-\u06FF\u0750-\u077F\uFB50-\uFEFF\s"\u200f.,:!\u061F\u060C-]*', ' ', t)  # Arabic script: not read aloud
    t = re.sub(r'\(\s*\)', '', t)
    t = re.sub(r'\s*\((?:RA|ra|r\.a\.?)\)', ', may Allah be pleased with him,', t)
    def ref(m):
        ch, a, b = int(m.group(1)), int(m.group(2)), m.group(3)
        return f' (Quran, chapter {words(ch)}, verse{"s" if b else ""} {words(a)}{" to " + words(int(b)) if b else ""})'
    t = re.sub(r'\s*\(\s*(?:Ch\.?|Chapter|Surah|Quran|Qur\'an)?\s*(\d{1,3}):(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*(?:Quran|Qur\'an)?\s*\)', ref, t)
    t = re.sub(r'^\s*Page \d+\.?\s*$', '', t)
    t = re.sub(r'\[(?:Islamic Server Home|Reference Materials|Glossary|Other Islamic Sites|Email MSA-USC)\]', '', t)
    t = re.sub(r",\s*,", ',', t)
    return _SAY.sub(_say, t)


# The same names spelled the way they sound, for engines that read spelling (Chatterbox)
RESPELL = {'Allaah': 'Allah', 'Quran': 'Qur-aan', "Qur'an": 'Qur-aan', 'Quranic': 'Qur-aanic', 'Umar': 'Oomar', 'Uthman': 'Uthmaan',
    'Hurairah': 'Hu-rayra', 'Hurayrah': 'Hu-rayra', 'Aishah': 'Aa-isha', 'Aisha': 'Aa-isha', 'Khadijah': 'Kha-deeja', 'Fatimah': 'Faa-tima',
    'Musa': 'Moosa', 'Isa': 'Eesa', 'Yusuf': 'Yoosuf', 'Yunus': 'Yoonus', 'Ibrahim': 'Ibra-heem', 'Ismail': 'Isma-eel', 'Ishaq': 'Is-haaq',
    'Yaqub': 'Ya-qoob', "Ya'qub": 'Ya-qoob', 'Ayyub': 'Ay-yoob', 'Dawud': 'Daa-wood', 'Sulaiman': 'Sulay-maan', 'Sulayman': 'Sulay-maan',
    'Luqman': 'Luq-maan', 'Hud': 'Hood', 'Salih': 'Saa-lih', 'Nuh': 'Nooh', 'Idris': 'Id-rees', 'Harun': 'Haa-roon', 'Iblis': 'Ib-lees',
    'Dhul-Qarnain': 'Thul-Qarnain', 'Dhul-Qarnayn': 'Thul-Qarnain', 'Dhan-Nun': 'Thun-Noon', 'Makkah': 'Makka', 'Madinah': 'Ma-deena',
    "Ka'bah": 'Kaaba', 'Kabah': 'Kaaba', 'Hadith': 'Ha-deeth', 'Sahih': 'Sa-heeh', 'Surah': 'Soorah', 'Abdullah': 'Abdul-laah',
    'Sufyan': 'Suf-yaan', 'Talib': 'Taa-lib', 'Ansar': 'An-saar', 'Uhud': 'Oohud', 'Ubayy': 'Ubay', 'Anas': 'Anas', 'Iblees': 'Ib-lees',
    'Bukhari': 'Bu-khaari', 'Al-Bukhari': 'Al-Bukhaari', 'Ramadan': 'Rama-daan', 'Jannah': 'Jan-nah', 'Zakat': 'Za-kaat', 'Salat': 'Sa-laat'}
_RE = re.compile(r"(?<![\w])['‘ʿ]?(" + '|'.join(sorted(map(re.escape, RESPELL), key=len, reverse=True)) + r")(?![\w])")


def speakable(t, phonemes=True):
    if phonemes: return islamic(direct(t))
    out = re.sub(r'\[([^\]]+)\]\(/[^/]*/\)', r'\1', islamic(direct(t)))   # drop the phoneme hints
    return _RE.sub(lambda m: RESPELL[m.group(1)], out)


class Kokoro:
    sr = 24000; limit = 400
    def __init__(self, voice):
        from kokoro import KPipeline
        self.voice = voice or 'am_onyx'
        self.p = KPipeline(lang_code=self.voice[0])
    def __call__(self, text):
        return np.concatenate([a.numpy() if hasattr(a, 'numpy') else a for _, _, a in self.p(text, voice=self.voice, speed=0.92)])


# The house narrator for every reading: Mark F. Smith's voice (from his public-domain LibriVox recordings),
# spoken by Chatterbox. A director picks the tone for each passage: steady for narration, more feeling for dialogue
# and dramatic moments, slower and quieter for the Quran, hadith and prayers.
HOUSE = 'mark3'
SITE = 'https://medfofana9-web.github.io/cadence/'
FX = 'highpass=f=60,acompressor=threshold=-24dB:ratio=2.5:attack=10:release=200,'
TONES = {'narration': (.5, .5, .65), 'dramatic': (.72, .5, .72), 'reverent': (.38, .32, .55)}


def tone(t):
    if re.search(r'\b(Quran|Qur.an|verse|Allah (?:says|said)|O Allah|O my Lord|Glory be|no god but|Narrated|Messenger of Allah said)\b', t, re.I): return 'reverent'
    if re.search(r'["“”!]', t): return 'dramatic'
    return 'narration'


def house_ref():
    ref = os.path.join(HERE, 'refs', HOUSE + '.wav')   # a new name for each new voice, so the old one is never reused
    if not os.path.exists(ref):
        import urllib.request
        os.makedirs(os.path.dirname(ref), exist_ok=True)
        urllib.request.urlretrieve(f'{SITE}tools/audiobook/refs/mark.wav?t={int(time.time())}', ref + '.part'); os.replace(ref + '.part', ref)
    return ref


def trim(a, sr):
    idx = np.where(np.abs(a) > 0.012)[0]
    return a[max(0, idx[0] - int(sr * .03)):idx[-1] + int(sr * .08)] if len(idx) else a


class Chatterbox:
    limit = 420           # about 70 words per pass, so a thought is read in one breath
    gaps = (0.45, 1.1)    # between passes, end of paragraph
    phonemes = False      # Chatterbox reads spelling, so Arabic names are respelled, not given as phonemes
    def __init__(self, voice):
        import torch
        dev = 'mps' if torch.backends.mps.is_available() else 'cuda' if torch.cuda.is_available() else 'cpu'
        if dev == 'mps':  # the published weights were saved on a GPU; load them onto the Mac's
            orig = torch.load; torch.load = lambda *a, **k: orig(*a, **{**k, 'map_location': torch.device('mps')})
        self.house = voice in (None, '', 'default', HOUSE)
        try:   # the audio watermark library fails to load on some Macs; the reading doesn't need it
            import perth
            if getattr(perth, 'PerthImplicitWatermarker', None) is None:
                class _NoMark:
                    def apply_watermark(self, wav, sample_rate=None, **k): return wav
                perth.PerthImplicitWatermarker = _NoMark
        except Exception: pass
        if self.house:   # the engine and the stretch of Mark's reading Med picked (Take 3, from Great Expectations)
            from chatterbox.tts_turbo import ChatterboxTurboTTS
            try:
                self.m = ChatterboxTurboTTS.from_pretrained(device=dev); self.m.prepare_conditionals(house_ref())
                self.m.generate('Testing.', temperature=.75)
            except Exception as e:
                if dev == 'cpu': raise
                import traceback; note(f'{dev} failed, using the CPU: ' + traceback.format_exc()[-1500:])
                torch.load = orig if dev == 'mps' else torch.load
                self.m = ChatterboxTurboTTS.from_pretrained(device='cpu'); self.m.prepare_conditionals(house_ref())
        else:
            from chatterbox.tts import ChatterboxTTS
            self.m = ChatterboxTTS.from_pretrained(device=dev)
            ref = voice if os.path.exists(voice) else os.path.join(HERE, 'refs', voice + '.wav')
            if os.path.exists(ref): self.m.prepare_conditionals(ref, exaggeration=.35)
        self.sr = self.m.sr
    def take(self, text):
        if self.house: w = self.m.generate(text, temperature={'reverent': .6, 'dramatic': .85}.get(tone(text), .75))
        else: w = self.m.generate(text, exaggeration=.35, cfg_weight=.4, temperature=.7)
        return trim(w.squeeze(0).cpu().numpy(), self.sr)
    def __call__(self, text):
        # a take far too long or too short for its words skipped, stuttered or repeated something: read it again
        n, best, bs = max(1, len(text.split())), None, 9
        for _ in range(3):
            w = self.take(text); spw = len(w) / self.sr / n
            if 0.24 <= spw <= 0.55: return w
            if abs(spw - .38) < bs: best, bs = w, abs(spw - .38)
        return best


def to_mp3(wav, sr, path, tags, cover, read=None, fx='', voice=''):
    import soundfile as sf, imageio_ffmpeg
    from mutagen.id3 import ID3, TIT2, TPE1, TPE2, TALB, TCON, TRCK, APIC, TXXX, ID3NoHeaderError
    import zlib, base64
    tmp = os.path.join(tempfile.gettempdir(), 'fof-narrate-%d.wav' % os.getpid())
    sf.write(tmp, wav, sr)
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-y', '-loglevel', 'error', '-i', tmp,
                    '-af', fx + 'loudnorm=I=-18:TP=-1.5:LRA=11', '-ac', '1', '-ar', '44100', '-b:a', '96k', path + '.part.mp3'], check=True)
    os.remove(tmp)
    try: id3 = ID3(path + '.part.mp3')
    except ID3NoHeaderError: id3 = ID3()
    id3.add(TIT2(encoding=3, text=tags['title'])); id3.add(TPE1(encoding=3, text=tags['author']))
    id3.add(TPE2(encoding=3, text=tags['author'])); id3.add(TALB(encoding=3, text=tags['book']))
    id3.add(TCON(encoding=3, text='Audiobook')); id3.add(TRCK(encoding=3, text=f"{tags['n']}/{tags['of']}"))
    if cover and os.path.exists(cover):
        id3.add(APIC(encoding=3, mime='image/png' if cover.endswith('png') else 'image/jpeg', type=3, desc='Cover', data=open(cover, 'rb').read()))
    if read:  # the chapter's text with when each sentence is spoken, for Read along in Fof Music
        id3.add(TXXX(encoding=3, desc='FOFREAD', text=base64.b64encode(zlib.compress(json.dumps(read, ensure_ascii=False, separators=(',', ':')).encode(), 9)).decode()))
    if voice: id3.add(TXXX(encoding=3, desc='FOFVOICE', text=voice))
    id3.save(path + '.part.mp3', v2_version=3)
    os.replace(path + '.part.mp3', path)   # appears all at once, so Fof Music never imports a half-written file


def _key(t): return re.sub(r'[^a-z0-9]+', ' ', re.sub(r'\(\d+ of \d+\)', '', t.lower())).strip()


def unrepeat(chunks, title):
    """No saying the same thing twice: the chapter's own heading (already read as the title), a line read again
    right after itself, and web addresses that come back on every page."""
    tk, out, recent = _key(title), [], []
    for c, end in chunks:
        c = re.sub(r'\b(?:https?://|www\.)\S+', '', c).strip()
        k = _key(c)
        if not k: continue
        if len(out) < 3 and (k == tk or (len(k) > 3 and tk.startswith(k))): continue
        if k in recent and len(k.split()) >= 5: continue   # a long line read again right after itself
        out.append((c, end)); recent = (recent + [k])[-4:]
    return out


def read_voice(f):
    try:
        from mutagen.id3 import ID3
        t = ID3(f).getall('TXXX:FOFVOICE'); return str(t[0].text[0]) if t else ''
    except Exception: return ''


ISLAMIC = re.compile(r'prophet|quran|qur.an|hadith|companion|muhammad|islam|muslim|animals in the|nuh|salman|messenger', re.I)
def house(a):
    """The Mac app asks for its old voice: run again in the house narrator's own environment. The first time, every
    book narrated before goes back in line (Islamic books first) and is read again; chapters are replaced one by one."""
    books = os.path.dirname(os.path.abspath(a.book)); done = os.path.join(books, 'Narrated'); mark = os.path.join(HERE, '.house-' + HOUSE)
    if os.path.basename(books) == 'Fof Music Books' and not os.path.exists(mark):
        names = [n for n in (os.listdir(done) if os.path.isdir(done) else []) if re.search(r'\.(epub|pdf)$', n, re.I)]
        names.sort(key=lambda n: (0 if ISLAMIC.search(n) else 1, n)); t0 = time.time() - 86400
        for k, n in enumerate(names):
            dst = os.path.join(books, n)
            if os.path.exists(dst): continue
            try: os.rename(os.path.join(done, n), dst); os.utime(dst, (t0 + k * 60, t0 + k * 60))   # the narrator takes the oldest first
            except OSError: pass
        open(mark, 'w').write('done')
    uv = os.path.join(HERE, 'uv')
    if not os.path.exists(uv):
        import shutil; uv = shutil.which('uv')
        if not uv: return            # no uv here (a plain test run): keep going in this environment
    pk = ['chatterbox-tts==0.1.7', 'soundfile', 'mutagen', 'imageio-ffmpeg', 'beautifulsoup4', 'lxml', 'pymupdf', 'wordfreq']
    args = [uv, 'run', '--quiet', '--python', '3.11', *[x for k in pk for x in ('--with', k)], os.path.abspath(__file__), a.book, a.out,
            '--engine', 'chatterbox', '--voice', HOUSE] + (['--limit-words', str(a.limit_words)] if a.limit_words else [])
    say(step='loading', engine='chatterbox'); sys.stdout.flush()
    os.environ['PYTORCH_ENABLE_MPS_FALLBACK'] = '1'; os.environ['FOF_KEEP_VOICE'] = '1'
    os.execv(uv, args)


def book_name(book, path):
    """PDFs often carry junk titles ('Full page fax print') and no author; the file name is usually right."""
    m = re.match(r'(.+?)\s*\(([^()]+)\)\s*(?:\(.*\))?\s*\.(?:pdf|epub)$', os.path.basename(path), re.I)
    junk = re.compile(r'^(full page|untitled|microsoft word|document|scan|unknown|\d+$)', re.I)
    if m and (junk.search(book.get('title') or '') or not (book.get('title') or '').strip()): book['title'] = m.group(1).strip()
    if m and (not (book.get('author') or '').strip() or re.search(r'unknown|winxp|admin|user|^chapter', book.get('author') or '', re.I)):
        if not re.search(r'z-lib|1lib', m.group(2)): book['author'] = m.group(2).strip()
    return book


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('book'); ap.add_argument('out')
    ap.add_argument('--engine', default='chatterbox'); ap.add_argument('--voice', default='default')
    ap.add_argument('--limit-words', type=int, default=0, help='only narrate this many words per chapter (for tests)')
    ap.add_argument('--only', default='', help='narrate only these chapter numbers, e.g. 3,4,5 (for cloud narration)')
    ap.add_argument('--list', action='store_true', help='print the chapters and their word counts, narrate nothing')
    a = ap.parse_args()
    if a.engine == 'kokoro' and not os.environ.get('FOF_KEEP_VOICE'): house(a)   # every reading is in the house voice
    vtag = HOUSE if a.engine != 'kokoro' and a.voice in ('', 'default', HOUSE) else f'{a.engine}:{a.voice}'

    work = tempfile.mkdtemp()
    book = book_name((epub_text.pdf if a.book.lower().endswith('.pdf') else epub_text.epub)(a.book, work), a.book)
    cover = os.path.join(work, book['cover']) if book.get('cover') else None
    folder = os.path.join(a.out, safe(book['title'])); os.makedirs(folder, exist_ok=True)
    chs = book['chapters']; total_words = sum(len(c['text'].split()) for c in chs)
    say(step='book', title=book['title'], author=book['author'], chapters=len(chs), words=total_words, folder=folder)
    if a.list: print(json.dumps({'title': book['title'], 'words': [len(c['text'].split()) for c in chs]})); return
    only = {int(x) for x in a.only.split(',') if x.strip()}

    tts = None
    for i, ch in enumerate(chs, 1):
        dest = os.path.join(folder, f"{i:02d} {safe(ch['title'])}.mp3")
        if only and i not in only: continue
        if os.path.exists(dest) and read_voice(dest) == vtag: say(step='skip', n=i); continue
        if tts is None:
            say(step='loading', engine=a.engine)
            tts = (Kokoro if a.engine == 'kokoro' else Chatterbox)(a.voice)
        text = ch['text']
        if a.limit_words: text = ' '.join(text.split()[:a.limit_words])
        chunks = [(ch['title'] + '.', True)] + unrepeat(list(sentences(text, tts.limit)), ch['title'])
        out, t0 = [np.zeros(int(tts.sr * 0.6), dtype=np.float32)], time.time()
        pos, read = int(tts.sr * 0.6), []   # read: [start ms, shown text, 1 if a paragraph ends here]
        for k, (c, para_end) in enumerate(chunks):
            said = speakable(c, getattr(tts, 'phonemes', True))
            if not re.search(r'\w', said): continue
            try: w = tts(said)
            except Exception as e: say(step='warn', chunk=k, error=str(e)[:200]); continue
            read.append([round(pos / tts.sr * 1000), c.strip(), 1 if para_end else 0])
            gp = getattr(tts, 'gaps', (0.28, 0.75)); gap = int(tts.sr * (gp[1] if para_end else gp[0] + (.3 if c.rstrip().endswith(('?', '!', '"', '”')) else 0)))
            out += [w.astype(np.float32), np.zeros(gap, dtype=np.float32)]; pos += len(w) + gap
            if k % 10 == 0: say(step='progress', n=i, of=len(chs), chunk=k, chunks=len(chunks), chapter=ch['title'])
        out.append(np.zeros(int(tts.sr * 1.2), dtype=np.float32))
        to_mp3(np.concatenate(out), tts.sr, dest, {'title': ch['title'], 'author': book['author'], 'book': book['title'], 'n': i, 'of': len(chs)}, cover, {'v': 1, 's': read}, FX if vtag == HOUSE else '', vtag)
        say(step='chapter', n=i, of=len(chs), chapter=ch['title'], seconds=round(time.time() - t0))
    say(step='done', title=book['title'], folder=folder)


if __name__ == '__main__':
    try: note('run ' + ' '.join(sys.argv[1:])); main()
    except BaseException as e:
        import traceback; note('FAILED ' + traceback.format_exc()); raise
