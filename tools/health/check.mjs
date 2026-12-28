// Fof Music health check (runs hourly in GitHub Actions, see .github/workflows/health.yml).
// 1. Problem reports the app sent in the last few hours (supabase/reports.sql). Reports from the FOF Music
//    Mac and iPhone app (platform fof-mac / fof-iphone) are filed in fof-music-desktop by its own health.yml.
// 2. Opens the live app in a real browser and visits the main screens, watching for crashes and failed loads.
// 3. Checks the catalogs are fresh and that sample lectures, reminders and recitations still play.
// Writes problems.json: [{ title, body }]. The workflow turns each into a GitHub issue (or a comment on the open one).
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';

const SITE = process.env.SITE || 'https://medfofana9-web.github.io/cadence/';
const RAW = 'https://raw.githubusercontent.com/medfofana9-web/cadence/main/';
// GitHub often skips hourly runs, so reports reach back to the last successful check (SINCE), up to 48 h
const lastOk = Date.parse(process.env.SINCE || '');
const HOURS = Math.max(Number(process.env.HOURS || 2), lastOk ? Math.min(48, Math.ceil((Date.now() - lastOk) / 36e5)) : 0);
const cfg = readFileSync('config.js', 'utf8');
const SB = cfg.match(/supabaseUrl:\s*'([^']+)'/)[1], KEY = cfg.match(/supabaseAnonKey:\s*'([^']+)'/)[1];
const problems = [], add = (title, body) => { if (!problems.some(p => p.title === title)) problems.push({ title: title.slice(0, 120), body }); };
const strip = u => String(u).replace(/[?#].*$/, '');
// The app reads the catalogs from GitHub's raw server first and falls back to the copy on the site, so a raw-server
// error there is not a problem by itself (a real failure still shows up as a stuck or blank screen, or a [catalog] issue).
const RAW_FALLBACK = /^https:\/\/raw\.githubusercontent\.com\/medfofana9-web\/cadence\/main\/lib\/(muslimcentral|mctafsir)\.json$/;

// 1. reports from people's copies of the app
try {
  const since = new Date(Date.now() - HOURS * 36e5 - 5 * 6e4).toISOString();
  const r = await fetch(`${SB}/rest/v1/app_reports?select=*&created_at=gt.${since}&order=created_at.desc&limit=500`, { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY } });
  if (!r.ok) throw new Error(`reports ${r.status} ${(await r.text()).slice(0, 200)}`);
  const by = new Map();
  for (const x of await r.json()) { if (x.kind === 'test' || String(x.platform).startsWith('fof-')) continue; /* FOF Music files its own */ const g = by.get(x.sig) || { ...x, n: 0, where: new Set(), versions: new Set() }; g.n++; g.where.add(x.platform); g.versions.add(x.version.slice(0, 8)); by.set(x.sig, g); }
  for (const g of by.values()) add(`[report] ${g.message}`, [`**Seen ${g.n}× in the last ${HOURS} h** on ${[...g.where].join(', ')} · versions ${[...g.versions].join(', ')}`,
    `Kind: ${g.kind} · screen: \`${g.route || '-'}\` · online: ${g.online} · signed in: ${g.signed_in}`, g.detail ? '```\n' + g.detail + '\n```' : '', `Signature: \`${g.sig}\``].filter(Boolean).join('\n\n'));
} catch (e) { add('[health] Problem reports could not be read', String(e.message || e)); }

// 2. the live app, screen by screen
const ROUTES = ['home', 'books', 'reciters', 'quran', 'quran/18', 'tafsir', 'tafsir/18', 'show/mc-menk-short', 'show/mc-khidr', 'podcasts', 'search', 'hadith', 'settings'];
const NOISE = /favicon|esm\.sh\/.*\.map|googletagmanager|doubleclick|ResizeObserver|net::ERR_ABORTED|artwork|mzstatic|\.(png|jpe?g|webp|gif|svg)$/i;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  let at = 'start'; const seen = [];
  page.on('pageerror', e => seen.push({ at, kind: 'crash', text: `${e.message}\n${(e.stack || '').split('\n').slice(0, 6).join('\n')}` }));
  page.on('console', m => { if (m.type() === 'error' && !NOISE.test(m.text()) && !RAW_FALLBACK.test(strip(m.location()?.url || ''))) seen.push({ at, kind: 'console error', text: m.text() }); });
  page.on('requestfailed', q => { const u = strip(q.url()); if (!NOISE.test(u) && !RAW_FALLBACK.test(u) && !/\.(mp3|m4a)$/.test(u)) seen.push({ at, kind: 'failed load', text: `${u} (${q.failure()?.errorText})` }); });
  page.on('response', r => { const u = strip(r.url()); if (r.status() >= 400 && !NOISE.test(u) && !(r.status() >= 500 && RAW_FALLBACK.test(u)) && !/\.(mp3|m4a)$/.test(u)) seen.push({ at, kind: `HTTP ${r.status()}`, text: u }); });
  await page.goto(SITE, { waitUntil: 'networkidle', timeout: 60000 });
  for (const r of ROUTES) {
    at = r; await page.evaluate(h => { location.hash = '#/' + h; }, r); await page.waitForTimeout(4500);
    const t = await page.evaluate(() => (document.querySelector('main') || document.body).innerText.trim());
    if (t.length < 20) seen.push({ at: r, kind: 'blank screen', text: 'The screen showed nothing.' });
    if (/Loading/.test(t) && t.length < 120) { await page.waitForTimeout(8000); const t2 = await page.evaluate(() => (document.querySelector('main') || document.body).innerText); if (/Loading/.test(t2) && t2.length < 120) seen.push({ at: r, kind: 'stuck loading', text: t2.slice(0, 200) }); }
  }
  for (const s of seen) add(`[live app] ${s.kind}: ${s.text.split('\n')[0].slice(0, 80)}`, `Screen: \`#/${s.at}\`\n\n\`\`\`\n${s.text.slice(0, 1500)}\n\`\`\``);
} catch (e) { add('[live app] The app did not open', String(e.stack || e)); }
await browser.close();

// 3. catalogs and sample audio
const playable = async (label, url, headers = {}) => {
  try { const r = await fetch(url, { headers: { Range: 'bytes=0-1', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', ...headers }, redirect: 'follow' });
    if (![200, 206].includes(r.status)) add(`[audio] ${label} does not play (HTTP ${r.status})`, `URL: ${strip(url)}`); }
  catch (e) { add(`[audio] ${label} does not play`, `URL: ${strip(url)}\n\n${e.message}`); }
};
for (const [file, min] of [['lib/muslimcentral.json', 'series'], ['lib/mctafsir.json', 'surahs']]) {
  try {
    // GitHub's raw server has short outages (503 with an XML page): try it three times, then the copy on the site
    let j; for (const [i, u] of [RAW + file, RAW + file, RAW + file, new URL(file, SITE).href].entries()) {
      if (i) await new Promise(ok => setTimeout(ok, 20000));
      const r = await fetch(u + '?t=' + Date.now()).catch(e => ({ ok: false, status: e.message }));
      if (r.ok) { j = await r.json(); break; } if (i === 3) throw new Error(`HTTP ${r.status} from the raw server and the site`);
    }
    const age = (Date.now() - j.built) / 36e5;
    if (age > 36) add(`[catalog] ${file} is ${Math.round(age)} hours old`, 'The daily "Muslim Central catalog" workflow has not updated it. Check that workflow\'s latest run.');
    const n = Object.keys(j[min] || {}).length; if (n < (min === 'series' ? 20 : 100)) add(`[catalog] ${file} looks too small (${n} ${min})`, 'A feed may have failed during the build.');
    if (min === 'series') for (const id of ['mc-menk-short', 'mc-khidr', 'mc-shady-all']) { const s = j.series.find(x => x.id === id); if (!s?.episodes?.length) add(`[catalog] ${id} is missing or empty`, file); else await playable(`${id} (${s.episodes[0].title})`, s.episodes[0].url); }
    else { const g = j.surahs['18']?.[0]; if (g) await playable(`Tafsir of al-Kahf (${g.speaker})`, g.episodes[0].url); }
  } catch (e) { add(`[catalog] ${file} could not be read`, String(e.message || e)); }
}
await playable('Imam Feysal, al-Mulk', 'https://archive.org/download/imam-faisal-muhammad/067.mp3');
await playable('Quran verse audio (Alafasy)', 'https://cdn.islamic.network/quran/audio/128/ar.alafasy/1.mp3');

writeFileSync('problems.json', JSON.stringify(problems, null, 1));
console.log(problems.length ? problems.map(p => '- ' + p.title).join('\n') : 'All clear');
