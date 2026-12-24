// Cloud library (Supabase): your songs live online so every device you sign in on can play them.
import { CONFIG } from '../config.js';
import { mergeFlowFeedback } from './flow.js';
import { writeActiveRow, libraryOwnerAllows } from './library-recovery.js';
import { kv, claimLibraryOwner } from './store.js';

let client = null, loading = null, sessionOwner=null;
function setSessionOwner(owner){if(sessionOwner!==owner){sessionOwner=owner;signed.clear();}}
const BUCKET = 'music';

export const cloudConfigured = () => !!(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);

export async function sb() {
  if (!cloudConfigured()) return null;
  if (client) return client;
  if (!loading) loading = import('https://esm.sh/@supabase/supabase-js@2.49.4').then(m => {
    client = m.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    client.auth.onAuthStateChange((_event,session)=>{if(sessionOwner!==session?.user?.id)setSessionOwner(null);});
    return client;
  }).finally(() => { loading = null; });
  return loading;
}

export async function acceptLibrarySession(owner) {
  const c=await sb(); if(!c||!owner)return 'changed';
  const current=async()=> (await c.auth.getSession()).data.session?.user?.id;
  if(await current()!==owner)return 'changed';
  const allowed=await claimLibraryOwner(owner);
  if(await current()!==owner)return 'changed';
  setSessionOwner(allowed?owner:null);
  return allowed?'accepted':'different';
}
export async function user() {
  const c = await sb(); if (!c) return null;
  const bound=await kv.get('libraryOwner',null);
  const { data } = await c.auth.getSession();
  const verified=data.session?.user;
  const allowed=libraryOwnerAllows(bound,verified?.id);
  setSessionOwner(allowed?verified.id:null);
  return allowed?verified:null;
}

export async function signIn(email, password) {
  const c = await sb();
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
}
export async function signUp(email, password) {
  const c = await sb();
  const { data, error } = await c.auth.signUp({ email, password });
  if (error) throw error;
  return !!data.session;
}
export async function signOut() {
  const c = await sb();
  const { error } = await c.auth.signOut({ scope: 'local' });
  if (error) throw error;
  setSessionOwner(null);
}
export async function changePassword(password) { const c = await sb(); const { error } = await c.auth.updateUser({ password }); if (error) throw error; }

/** Listening history, settings and play log, one row per person. */
export async function pullState() {
  const c = await sb();const me=(await user())?.id;if(!c||!me)return null;
  const { data, error } = await c.from('user_state').select('data,updated_at').eq('user_id',me).maybeSingle();
  if (error) throw error;
  return data;
}
export function mergeListeningProgress(saved = {}, incoming = {}) {
  const progress = { ...saved };
  for (const [id, entry] of Object.entries(incoming)) {
    if (!progress[id] || (entry.at || 0) >= (progress[id].at || 0)) progress[id] = entry;
  }
  return progress;
}

export async function pushState(data,expectedOwner) {
  const c = await sb(); const me = (await user())?.id; if (!c || !me || me!==expectedOwner) return;
  for (let attempt = 0; attempt < 4; attempt++) {
    if((await user())?.id!==me)throw Error('Account changed');
    const { data: saved, error } = await c.from('user_state').select('data,updated_at').eq('user_id', me).maybeSingle();
    if (error) throw error;
    const progress = mergeListeningProgress(saved?.data?.pod?.prog, data.pod?.prog);
    const episodes = new Map([...(saved?.data?.eps || []), ...(data.eps || [])].map(e => [e.id, e]));
    const eps = [...episodes.values()].sort((a, b) => (progress[b.id]?.at || 0) - (progress[a.id]?.at || 0)).slice(0, 150);
    const updated_at = new Date(Math.max(Date.now(), (Date.parse(saved?.updated_at) || 0) + 1)).toISOString();
    const next = { data: { ...data, flowFeedback: mergeFlowFeedback(data.flowFeedback, saved?.data?.flowFeedback), pod: { ...data.pod, prog: progress }, eps }, updated_at };
    if((await user())?.id!==me)throw Error('Account changed');
    if (!saved) {
      const result = await c.from('user_state').insert({ user_id: me, ...next });
      if (!result.error) return;
      if (result.error.code !== '23505') throw result.error;
    } else {
      const result = await c.from('user_state').update(next).eq('user_id', me).eq('updated_at', saved.updated_at).select('updated_at');
      if (result.error) throw result.error;
      if (result.data?.length) return;
    }
  }
  throw new Error('Listening progress changed on another device. Sync will retry.');
}
/** Removes everything this person has stored online: songs, artwork, playlists, history. */
export async function deleteEverything() {
  const c = await sb(); if (!c || !(await user())) return;
  const me = await uid();
  await c.storage.from(BUCKET).remove([`${me}/sync/youtube.json`]);
  for (const folder of ['audio', 'art']) {
    for (;;) {
      const { data } = await c.storage.from(BUCKET).list(`${me}/${folder}`, { limit: 100 });
      if (!data?.length) break;
      await c.storage.from(BUCKET).remove(data.map(f => `${me}/${folder}/${f.name}`));
    }
  }
  await c.from('tracks').delete().eq('user_id', me);
  await c.from('playlists').delete().eq('user_id', me);
  await c.from('user_state').delete().eq('user_id', me);
}

export async function pullTracks() {
  const c = await sb(); const me=(await user())?.id; if (!c || !me) return null;
  return pullAll(c, 'tracks', 'id,data,deleted,updated_at',me);
}
export async function pullPlaylists() {
  const c = await sb(); const me=(await user())?.id; if (!c || !me) return null;
  return pullAll(c, 'playlists', 'id,data,deleted',me);
}
/** The database hands back at most 1,000 rows per request, so big libraries are read page by page. */
async function pullAll(c, table, cols, owner) {
  const PAGE = 1000, out = [], seen=new Set();
  for (;;) {
    if ((await user())?.id!==owner) throw Error('Account changed');
    const { data, error } = await c.from(table).select(cols).eq('user_id',owner).order('id').range(out.length, out.length + PAGE - 1);
    if (error) throw error;
    if ((await user())?.id!==owner) throw Error('Account changed');
    if (!data?.length) return out; // ask until an empty page, not a short page
    for(const row of data){if(!row.id || seen.has(row.id))throw Error('Library changed during pagination');seen.add(row.id);out.push(row);}
  }
}

export async function assertTrackWritable(id,owner) {
  const c=await sb();if(!c || !owner || (await user())?.id!==owner)throw Error('Account changed');
  const row=await c.from('tracks').select('deleted').eq('user_id',owner).eq('id',id).maybeSingle();
  if(row.error)throw row.error;
  if(row.data?.deleted)throw Error('Cloud removal needs review');
  if((await user())?.id!==owner)throw Error('Account changed');
}
export async function saveTrack(t,owner) {
  const c = await sb(); const me=(await user())?.id; if(owner && me!==owner)throw Error('Account changed');if (!c || !me) return false;
  if (t.remoteRemoved)throw Error('Cloud removal or account change needs review');
  const { audioUrl, artUrlLocal, local, downloaded, remoteRemoved, ...data } = t;
  return writeActiveRow(c,'tracks',me,t.id,data,async()=> (await user())?.id===me);
}
export async function deleteTrack(id) {
  const c = await sb(); if (!c || !(await user())) return;
  await c.from('tracks').upsert({ user_id: await uid(), id, data: {}, deleted: true, updated_at: new Date().toISOString() });
  await c.storage.from(BUCKET).remove([await full(`audio/${id}`), await full(`art/${id}`)]);
  if (r2On()) await r2Delete([`audio/${id}`, `art/${id}`]);
}
export async function savePlaylist(p,owner) {
  const c = await sb(); const me=(await user())?.id; if(owner && me!==owner)throw Error('Account changed');if (!c || !me) return false;
  if (p.remoteRemoved)throw Error('Cloud removal or account change needs review');
  const {remoteRemoved,...data}=p;
  return writeActiveRow(c,'playlists',me,p.id,data,async()=> (await user())?.id===me);
}
export async function deletePlaylist(id) {
  const c = await sb(); if (!c || !(await user())) return;
  await c.from('playlists').upsert({ user_id: await uid(), id, data: {}, deleted: true, updated_at: new Date().toISOString() });
}

async function uid() { return (await user())?.id || null; }
const full = async path => `${await uid()}/${path}`;

/* ---- Cloudflare R2 (when CONFIG.filesUrl is set): bigger free storage and free streaming ---- */
export const r2On = () => !!CONFIG.filesUrl;
async function token() { const c = await sb(); const { data } = await c.auth.getSession(); return data.session?.access_token; }
const PART = 50 * 1024 * 1024;
async function ownerToken(owner){const c=await sb();if(!owner||!libraryOwnerAllows(await kv.get('libraryOwner',null),owner))throw Error('Account changed');const {data}=await c.auth.getSession();if(data.session?.user?.id!==owner)throw Error('Account changed');return data.session.access_token;}
async function r2Put(path, blob, owner) {
  if (blob.size > 90 * 1024 * 1024) return r2PutParts(path, blob, owner);
  const r = await fetch(`${CONFIG.filesUrl}/f/${owner}/${path}`, { method: 'PUT', headers: { authorization: `Bearer ${await ownerToken(owner)}`, 'content-type': blob.type || 'application/octet-stream' }, body: blob });
  if (!r.ok) throw new Error('upload ' + r.status);
  return true;
}
async function r2PutParts(path, blob, owner) {
  const base = `${CONFIG.filesUrl}/f/${owner}/${path}`;
  const auth = async () => ({ authorization: `Bearer ${await ownerToken(owner)}` });
  const c = await fetch(`${base}?mp=create`, { method: 'POST', headers: { ...(await auth()), 'content-type': blob.type || 'application/octet-stream' } });
  if (!c.ok) throw new Error('upload ' + c.status);
  const { uploadId } = await c.json();
  const id = encodeURIComponent(uploadId), parts = [];
  try {
    for (let i = 0, n = 1; i < blob.size; i += PART, n++) {
      let r;
      for (let tries = 0; tries < 3; tries++) {
        r = await fetch(`${base}?mp=${id}&part=${n}`, { method: 'PUT', headers: await auth(), body: blob.slice(i, i + PART) }).catch(() => null);
        if (r?.ok) break;
      }
      if (!r?.ok) throw new Error('upload part ' + n);
      parts.push(await r.json());
    }
    const d = await fetch(`${base}?mp=${id}&done=1`, { method: 'POST', headers: { ...(await auth()), 'content-type': 'application/json' }, body: JSON.stringify({ parts }) });
    if (!d.ok) throw new Error('upload ' + d.status);
    return true;
  } catch (e) {
    fetch(`${base}?mp=${id}`, { method: 'DELETE', headers: await auth() }).catch(() => {});
    throw e;
  }
}
async function r2Delete(paths) {
  const t = await token(), me = await uid();
  await Promise.all(paths.map(p => fetch(`${CONFIG.filesUrl}/f/${me}/${p}`, { method: 'DELETE', headers: { authorization: `Bearer ${t}` } }).catch(() => {})));
}
export let lastFileError = '';
/** Where a file goes in your R2 storage, with a sign-in token: the iPhone app uploads sleep clips straight from disk. */
export async function r2Target(path) { const owner=await uid();if(!owner)throw Error('Account changed');return { url: `${CONFIG.filesUrl}/f/${owner}/${path}`, token: await ownerToken(owner) }; }
export const removeR2 = paths => r2Delete(paths);
async function r2Sign(paths,me) {
  if (!me || (await uid())!==me) { lastFileError = 'not signed in'; return; }
  const send = async () => fetch(`${CONFIG.filesUrl || 'https://cadence-files.medfofana9.workers.dev'}/sign`, { method: 'POST', headers: { authorization: `Bearer ${await ownerToken(me)}`, 'content-type': 'application/json' }, body: JSON.stringify({ paths: paths.map(p => `${me}/${p}`) }) });
  let r;
  try {
    r = await send();
    // an expired sign-in (common after the phone has been asleep) gets refreshed once
    if (r.status === 401) { const c = await sb(); await c.auth.refreshSession().catch(() => {}); r = await send(); }
  } catch (e) { lastFileError = 'network: ' + (e.message || e); return; }
  if (!r.ok) { lastFileError = 'storage ' + r.status; return; }
  const { urls } = await r.json();
  if((await uid())!==me)return;
  for (const [full, u] of Object.entries(urls || {})) if(full.startsWith(me+'/'))signed.set(cacheKey(me,full.slice(me.length + 1),true), { url: u, exp: Date.now() + 1000 * 60 * 60 * 11 });
  lastFileError = '';
}
/** Old Supabase copies, removed after a song has moved to R2. */
export async function removeSupabaseFiles(paths) {
  const c = await sb(); if (!c) return;
  const me = await uid();
  for (let i = 0; i < paths.length; i += 100) await c.storage.from(BUCKET).remove(paths.slice(i, i + 100).map(p => `${me}/${p}`));
}
export async function supabaseBlob(path) {
  const c = await sb(); const { data } = await c.storage.from(BUCKET).createSignedUrl(await full(path), 600);
  if (!data?.signedUrl) return null;
  const r = await fetch(data.signedUrl); return r.ok ? await r.blob() : null;
}

/** Uploads to R2 when it's set up (returns 'r2'), otherwise to Supabase storage (returns 'sb'). */
export async function uploadFile(path, blob,expectedOwner) {
  const c = await sb(); const owner=await uid();if (!c || !owner) return false;
  if(expectedOwner && expectedOwner!==owner)throw Error('Account changed');
  if (r2On()) { await r2Put(path, blob,owner); return 'r2'; }
  const { error } = await c.storage.from(BUCKET).upload(`${owner}/${path}`, blob, { upsert: true, contentType: blob.type || 'application/octet-stream', cacheControl: '31536000' });
  if (error) throw error;
  return 'sb';
}

const signed = new Map();
const cacheKey=(owner,path,r2)=>JSON.stringify([owner,!!r2,path]);
export async function fileUrl(path, r2, { refresh = false } = {}) {
 const owner=await uid();if(!owner)return null;
 const k=cacheKey(owner,path,r2);
 if(refresh)signed.delete(k);
 const hit=signed.get(k);
 if(hit?.exp>Date.now())return hit.url;
 if(r2){
  await r2Sign([path],owner);
  return (await uid())===owner ? signed.get(k)?.url||null : null;
 }
 const c=await sb();if(!c)return null;
 const {data,error}=await c.storage.from(BUCKET).createSignedUrl(owner+'/'+path,60*60*12);
 if((await uid())!==owner)return null;
 if(error)return fileUrl(path,true,{refresh});
 if(!data?.signedUrl)return null;
 signed.set(k,{url:data.signedUrl,exp:Date.now()+1000*60*60*11});
 return data.signedUrl;
}
export async function fileUrls(paths,r2){
 const owner=await uid();if(!owner)return;
 const need=paths.filter(p=>!(signed.get(cacheKey(owner,p,r2))?.exp>Date.now()));
 if(r2){
  for(let i=0;i<need.length;i+=400){if((await uid())!==owner)return;await r2Sign(need.slice(i,i+400),owner);}
  return;
 }
 if(!need.length)return;
 const c=await sb();if(!c)return;
 const prefix=owner+'/';
 const {data}=await c.storage.from(BUCKET).createSignedUrls(need.map(p=>prefix+p),60*60*12);
 if((await uid())!==owner)return;
 for(const d of data||[])if(d.signedUrl&&d.path.startsWith(prefix))signed.set(cacheKey(owner,d.path.slice(prefix.length),false),{url:d.signedUrl,exp:Date.now()+1000*60*60*11});
}
export const cachedUrl=(path,r2)=>sessionOwner&&signed.get(cacheKey(sessionOwner,path,r2))?.url||null;

/* ---- Live link between your signed-in devices (what's playing, hand-offs). Messages only, nothing stored. ---- */
let liveChan = null;
export async function live(onMsg) {
  const c = await sb(); const me = await uid(); if (!c || !me) return false;
  if (liveChan) { try { await c.removeChannel(liveChan); } catch {} liveChan = null; }
  const ch = c.channel('fof-live-' + me, { config: { broadcast: { self: false } } });
  ch.on('broadcast', { event: 'p' }, ({ payload }) => onMsg(payload));
  const ok = await new Promise(res => { const t = setTimeout(() => res(false), 10000); ch.subscribe(s => { if (s === 'SUBSCRIBED') { clearTimeout(t); res(true); } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') { clearTimeout(t); res(false); } }); });
  if (ok) liveChan = ch; else { try { await c.removeChannel(ch); } catch {} }
  return ok;
}
export function liveSend(payload) { try { liveChan?.send({ type: 'broadcast', event: 'p', payload }); } catch {} }
export const liveOn = () => !!liveChan && liveChan.state === 'joined';
/** A free book from an approved library, downloaded through your file storage (the libraries block direct downloads). */
export async function fetchBook(link) {
  if (!CONFIG.filesUrl) throw new Error('no file storage');
  const r = await fetch(`${CONFIG.filesUrl}/book?url=${encodeURIComponent(link)}`, { headers: { authorization: `Bearer ${await token()}` } });
  if (!r.ok) throw new Error('book ' + r.status);
  return r.blob();
}

/* Incoming songs: the Mac helper uploads new downloads to incoming/<upload key>/, no app needed. */
const INCOMING = 'incoming';
/** This person's upload key for the Mac helper (made the first time it's asked for). */
export async function ingestKey() {
  const c = await sb(); if (!c || !(await user())) return null;
  let { data, error } = await c.from('ingest_keys').select('key').maybeSingle();
  if (error) throw error;
  if (!data) ({ data, error } = await c.from('ingest_keys').insert({}).select('key').single());
  if (error) throw error;
  return data?.key || null;
}
/** Songs waiting to be added: [{ path, name, size }] */
export async function incomingList() {
  const c = await sb(); const k = await ingestKey(); if (!c || !k) return [];
  const { data, error } = await c.storage.from(INCOMING).list(k, { limit: 200, sortBy: { column: 'created_at', order: 'asc' } });
  if (error) throw error;
  return (data || []).filter(o => o.id && o.name && !o.name.startsWith('.')).map(o => ({ path: k + '/' + o.name, name: incomingName(o.name), size: o.metadata?.size || 0 }));
}
// stored as <time>_<file name in base64url>.<ext>, so any song title (accents, Arabic, emoji) survives
function incomingName(obj) {
  const m = /^\d+_([A-Za-z0-9_-]+)\.[a-z0-9]+$/i.exec(obj);
  if (!m) return obj;
  try { const b = atob(m[1].replace(/-/g, '+').replace(/_/g, '/')); return new TextDecoder().decode(Uint8Array.from(b, ch => ch.charCodeAt(0))); } catch { return obj; }
}
export async function incomingGet(path) {
  const c = await sb(); const { data, error } = await c.storage.from(INCOMING).download(path);
  if (error) throw error; return data;
}
export async function incomingDone(paths) {
  const c = await sb(); if (!paths.length) return;
  const { error } = await c.storage.from(INCOMING).remove(paths); if (error) throw error;
}
