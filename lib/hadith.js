// Hadith: the major collections in Arabic and English, from the open hadith-api dataset
// (github.com/fawazahmed0/hadith-api, served by jsDelivr). Each book loads once and is kept on this device.
import { kv } from './store.js';
import BOOKS from './hadith-books.js';

const API = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/';
export const COLLECTIONS = BOOKS;
export const coll = k => BOOKS.find(c => c.k === k);
export const SAHIH = new Set(['bukhari', 'muslim']);
export const FORTY = new Set(['nawawi', 'qudsi', 'dehlawi']);

const j = async u => { const r = await fetch(u); if (!r.ok) throw new Error('hadith ' + r.status); return r.json(); };
const mem = new Map();
/** Every hadith in one book of a collection: number, Arabic, English, grade. */
export async function book(k, b) {
  const key = `hd2-${k}-${b}`;
  if (mem.has(key)) return mem.get(key);
  const c = await kv.get(key, null);
  if (c) { mem.set(key, c); return c; }
  const [en, ar] = await Promise.all([j(`${API}eng-${k}/sections/${b}.json`), j(`${API}ara-${k}/sections/${b}.json`).catch(() => null)]);
  const arBy = new Map((ar?.hadiths || []).map(h => [h.hadithnumber, h.text]));
  const out = en.hadiths.filter(h => h.text.trim()).map(h => ({
    n: h.hadithnumber, ar: (arBy.get(h.hadithnumber) || '').trim(), en: tidy(h.text),
    g: SAHIH.has(k) ? 'Sahih' : gradeOf(h.grades), gs: (h.grades || []).map(x => [x.name, x.grade]), ref: h.reference?.hadith || 0,
  }));
  mem.set(key, out); kv.set(key, out);
  return out;
}
const tidy = t => t.replace(/\s+/g, ' ').replace(/:(\S)/, ': $1').trim();
/** The first scholar's grading, as the collection states it. */
function gradeOf(gs) {
  if (!gs?.length) return '';
  const g = gs.find(x => /albani/i.test(x.name)) || gs[0];
  return g.grade.replace(/\s*\(.*$/, '').trim();
}

/** Topics are the collections' own book titles, grouped by subject. */
export const TOPICS = [
  ['faith', 'Faith', /\b(faith|belief|iman|tawhid|oneness|sunnah)\b/i],
  ['prayer', 'Prayer', /\b(prayer|salat|adhan|witr|friday|mosque|eclipse|tahajjud|times of)\b/i],
  ['fasting', 'Fasting', /\b(fasting|saum|sawm|i'?tikaf|ramadan)\b|^fast\b/i],
  ['charity', 'Charity', /\b(zakat|charity|sadaqa)\b/i],
  ['hajj', 'Hajj', /\b(hajj|pilgrimage|umrah|sacrific)/i],
  ['knowledge', 'Knowledge', /\b(knowledge|quran|tafsir|commentary|virtues of the qur)/i],
  ['character', 'Character and manners', /\b(manners|adab|good conduct|righteousness|virtue|kindness|greeting|etiquette|asking permission|dress|clothing)\b/i],
  ['family', 'Marriage and family', /\b(marriage|wedlock|nikah|divorce|suckling|li'?an|wives|kinship)\b/i],
  ['heart', 'Softening the heart', /\b(softening|heart|riqaq|zuhd|asceticism|piety|repentance|tawba)\b/i],
  ['dua', 'Supplication and remembrance', /\b(invocation|supplication|du'?a|dhikr|seeking forgiveness)\b/i],
  ['hereafter', 'Death and the hereafter', /\b(funeral|janaiz|jana'?iz|resurrection|judg(e)?ment|paradise|garden|hell|fire|signs of the hour|tribulations|fitan|the last hour)\b/i],
  ['prophets', 'Prophets and companions', /\b(prophets?|companions|merits|biography|maghazi|expeditions)\b/i],
  ['money', 'Work, trade and money', /\b(sales|trade|business|loans|debts|wages|hiring|partnership|transactions|agriculture|inheritance|wills|gifts|lost)\b/i],
  ['food', 'Food and drink', /^(?!.*pilgrim).*\b(food|meals|drinks|hunting|slaughter)\b/i],
  ['purity', 'Purification', /\b(purification|purity|ablution|wudu|ghusl|bathing|tayammum|menstrua|water)\b/i],
];
/** The books of every collection that fall under a topic. */
export function topicBooks(id) {
  const t = TOPICS.find(x => x[0] === id); if (!t) return [];
  const out = [];
  for (const c of BOOKS) for (const [b, name, n] of c.books) if (t[2].test(name) && !FORTY.has(c.k)) out.push({ k: c.k, coll: c.name, b, name, n });
  return out;
}
export const topicCount = id => topicBooks(id).reduce((a, x) => a + x.n, 0);

/** Hadith of the day: rotates through the forty of an-Nawawi and the forty Qudsi. */
export function daily(at = Date.now()) {
  const all = [...Array(42)].map((_, i) => ['nawawi', i + 1]).concat([...Array(40)].map((_, i) => ['qudsi', i + 1]));
  const [k, n] = all[Math.floor((at - new Date(at).getTimezoneOffset() * 6e4) / 864e5) % all.length];
  return { k, b: 1, n };
}

/** What the narrator says: the English text, read the way a person would. */
export const spoken = t => t
  .replace(/\(\s*ﷺ\s*\)|ﷺ|\(saw\)|\(s\.a\.w\.?\)/gi, ', peace be upon him,')
  .replace(/\((ra|r\.a\.?)\)/gi, ', may Allah be pleased with him,')
  .replace(/\(swt\)/gi, '')
  .replace(/\[[^\]]*\]/g, '').replace(/[`'](?=[A-Z])/g, '')
  .replace(/\bb\.\s/g, 'bin ').replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/\s+/g, ' ').trim();

const arts = new Map();
const TINT = { bukhari: ['#3a2a17', '#e6c98a'], muslim: ['#16314a', '#b5d4f4'], nawawi: ['#3b1b26', '#efb6cb'], qudsi: ['#1a2a24', '#9fd1bf'], abudawud: ['#24243e', '#cdb8ee'], tirmidhi: ['#2f3320', '#d6e09a'], nasai: ['#203a3a', '#9fd8d8'], ibnmajah: ['#3d2a20', '#f0c2a2'], malik: ['#2a2f45', '#b7c2f0'], dehlawi: ['#33283f', '#e9dcb4'] };
export const tint = k => TINT[k] || ['#1f3b33', '#9fd1bf'];
/** A plain cover for the lock screen and the collection tile: the collection's own color and Arabic title. */
export function cover(k) {
  if (arts.has(k)) return arts.get(k);
  const c0 = coll(k), [bg, fg] = tint(k);
  const c = document.createElement('canvas'); c.width = c.height = 600; const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, 600, 600);
  x.strokeStyle = fg; x.globalAlpha = .35; x.lineWidth = 2; x.strokeRect(36, 36, 528, 528); x.globalAlpha = 1;
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = '68px "Geeza Pro","Noto Naskh Arabic","Amiri",serif'; x.fillText(c0?.ar || '', 300, 250);
  x.font = '600 36px -apple-system,system-ui,sans-serif'; x.fillText(c0?.name || 'Hadith', 300, 440);
  x.globalAlpha = .65; x.font = '26px -apple-system,system-ui,sans-serif'; x.fillText('Hadith', 300, 490);
  const u = c.toDataURL('image/jpeg', .86); arts.set(k, u); return u;
}

/** Where the Prophet's own words begin (after "the Messenger of Allah said:"), or -1 when the hadith doesn't say. */
export function wordsAt(en) {
  const m = /(?<!\b(?:by|to|with|near|before|upon|from|asked|of|for|about|behind|beside|towards?)\s+)\b(Messenger of Allah|Allah's Messenger|Apostle of Allah|Allah's Apostle|the Prophet|the Messenger)\b(?:\s*\([^)]*\))?[^.:"“]{0,40}?\b(said|say|says|saying|replied|used to say)\b[^:"“]{0,25}?[:,]?\s*["“]?/i.exec(en);
  if (!m) return -1;
  const at = m.index + m[0].length;
  return en.length - at > 25 ? at : -1;
}

/** What the gradings mean, in a line each. */
export const GRADES = [
  [/sahih/i, 'Sahih', 'Authentic. A connected chain of trustworthy, precise narrators, with no hidden flaw.'],
  [/hasan/i, 'Hasan', 'Good. Accepted, with narrators slightly less precise than a sahih chain.'],
  [/da.?if|weak/i, 'Da‘if', 'Weak. Something in the chain falls short, so it isn’t relied on for rulings.'],
  [/maudu|mawdu|fabricat/i, 'Mawdu‘', 'Fabricated. Falsely attributed to the Prophet ﷺ.'],
  [/munkar/i, 'Munkar', 'Rejected. A weak narrator contradicts what stronger narrators report.'],
  [/shadh/i, 'Shadh', 'Irregular. A reliable narrator goes against more reliable ones.'],
];
export const gradeInfo = g => GRADES.find(x => x[0].test(g || ''));

const FULL = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/';
/** Every English hadith of a collection as [number, book, text], downloaded once and kept on this device. */
async function allOf(k) {
  const key = 'hdx-' + k, c = await kv.get(key, null); if (c) return c;
  const d = await j(`${FULL}eng-${k}.min.json`);
  const out = d.hadiths.filter(h => h.text?.trim()).map(h => [h.hadithnumber, h.reference?.book || 0, tidy(h.text)]);
  kv.set(key, out); return out;
}
const fold = t => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ`'’‘]/g, '');
/** Hadith in every collection that contain all the words searched for. */
export async function search(q, onStep) {
  const words = fold(q).split(/\s+/).filter(w => w.length > 1); if (!words.length) return [];
  const res = [];
  for (const c of BOOKS) {
    onStep?.(c);
    const all = await allOf(c.k);
    for (const [n, b, t] of all) { const f = fold(t); if (words.every(w => f.includes(w))) res.push({ k: c.k, b, n, en: t }); }
  }
  return res;
}
