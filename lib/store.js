// Local library storage (IndexedDB). Songs, audio files, artwork, lyrics and playlists live on this device.
const DB_NAME = 'cadence';
const STORES = ['tracks', 'audio', 'art', 'thumbs', 'lyrics', 'playlists', 'kv'];
let dbp;

function open() {
  if (dbp) return dbp;
  const p = dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    req.onsuccess = () => {
      const db = req.result;
      // iOS can drop the connection while the app sleeps; the next save opens a fresh one
      db.onclose = () => { if (dbp === p) dbp = null; };
      db.onversionchange = () => { db.close(); if (dbp === p) dbp = null; };
      resolve(db);
    };
    req.onerror = () => { if (dbp === p) dbp = null; reject(req.error || new Error('Couldn’t open storage on this device')); };
  });
  return dbp;
}

// A transaction cut off with no reason given (the connection closed or the app was put to sleep) gets one retry
const cutOff = e => !e || e.name === 'InvalidStateError' || /connection|closing|lost/i.test(e.message || '');

function tx1(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(r => { out = r; });
    t.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

async function tx(store, mode, fn) {
  try { return await tx1(store, mode, fn); }
  catch (e) {
    if (!cutOff(e)) throw e;
    dbp = null;
    try { return await tx1(store, mode, fn); }
    catch (e2) { throw e2 || new Error('Saving on this device was interrupted'); }
  }
}

export const db = {
  get: (store, key) => tx(store, 'readonly', s => s.get(key)),
  put: (store, key, val) => tx(store, 'readwrite', s => { s.put(val, key); }),
  del: (store, key) => tx(store, 'readwrite', s => { s.delete(key); }),
  keys: (store) => tx(store, 'readonly', s => s.getAllKeys()),
  all: async (store) => {
    const db_ = await open();
    return new Promise((resolve, reject) => {
      const t = db_.transaction(store, 'readonly');
      const s = t.objectStore(store);
      const keys = s.getAllKeys(), vals = s.getAll();
      t.oncomplete = () => resolve(keys.result.map((k, i) => [k, vals.result[i]]));
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Reading storage on this device was interrupted'));
    });
  },
  clear: (store) => tx(store, 'readwrite', s => { s.clear(); }),
};

export const kv = {
  async get(key, fallback) { const v = await db.get('kv', key); return v === undefined ? fallback : v; },
  set(key, val) { return db.put('kv', key, val); },
};

export async function storageInfo() {
  try { const e = await navigator.storage.estimate(); return { used: e.usage || 0, quota: e.quota || 0 }; } catch { return null; }
}
export const isQuotaError = e => e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''));

export async function persist() {
  try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch {}
}

// Claim once in an IndexedDB read-write transaction (including across tabs).
// Existing rows, files and older account data are never moved or erased.
export async function claimLibraryOwner(owner) {
 if(typeof owner!=='string'||!owner) return false;
 const storage=await open();
 return new Promise((resolve,reject)=>{
   const tx=storage.transaction('kv','readwrite'), kv=tx.objectStore('kv');
   const request=kv.get('libraryOwner');let allowed=false;
   request.onsuccess=()=>{
     const bound=request.result;
     allowed=bound===undefined || bound===owner;
     if(bound===undefined)kv.put(owner,'libraryOwner');
   };
   tx.oncomplete=()=>resolve(allowed);
   tx.onerror=()=>reject(tx.error);
   tx.onabort=()=>reject(tx.error||new Error('Library owner could not be verified'));
 });
}
