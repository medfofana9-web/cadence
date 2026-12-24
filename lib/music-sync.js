// The desktop sends metadata only. Never accept media URLs or credentials from this file.
export function parseMusicLibrary(input){
 if(input?.v!==1||!Number.isFinite(input.at)||!Array.isArray(input.tracks)||!Array.isArray(input.songs))throw Error('Unsupported music library');
 let skipped=Math.max(0,Number(input.skipped)||0);
 const map=new Map(),text=value=>typeof value==='string'?value.slice(0,500):'';
 for(const row of input.tracks){
  if(typeof row?.id!=='string'||!/^[\w-]{11}$/.test(row.id)||map.has(row.id)){skipped++;continue;}
  const vid=row.id,art=text(row.art),duration=text(row.duration);
  map.set(vid,{id:'ym-'+vid,vid,kind:'ytmusic',category:'Music',ext:true,title:text(row.title)||'Untitled',
   artist:text(row.artist)||'Unknown artist',album:text(row.album),year:text(row.year),explicit:!!row.explicit,
   duration:/^(?:\d+:){1,2}\d{1,2}$/.test(duration)?duration.split(':').reduce((n,x)=>n*60+Number(x),0):0,
   art:/^https:\/\/(?:[\w-]+\.)*(?:ytimg\.com|googleusercontent\.com|ggpht\.com)\//.test(art)?art:'https://i.ytimg.com/vi/'+vid+'/hqdefault.jpg'});
 }
 const rows=ids=>Array.isArray(ids)?ids.flatMap(id=>{const t=map.get(id);if(!t){skipped++;return [];}return [t];}):[];
 const lists=items=>Array.isArray(items)?items.map(p=>({title:text(p?.title)||'Playlist',tracks:rows(p?.ids)})):[];
 const liked=rows(input.liked);
 for(const t of liked)t.liked=true;
 return {at:input.at,all:[...map.values()],songs:[...new Map([...liked,...rows(input.songs)].map(t=>[t.id,t])).values()],liked,history:rows(input.history),playlists:lists(input.playlists),shelves:lists(input.shelves),skipped};
}

// Keep known locally hearted recordings even when the latest mirror omits them.
export function recoverMirrorHearts(snapshot, ids, remembered={}) {
 const all=new Map(snapshot.all.map(t=>[t.id,t]));
 const liked=new Map(snapshot.liked.map(t=>[t.id,t]));
 const songs=new Map(snapshot.songs.map(t=>[t.id,t]));
 for(const t of all.values()) t.youtubeLiked=!!t.liked;
 for(const id of ids){
  if(!/^ym-[A-Za-z0-9_-]{11}$/.test(id))continue;
  let t=all.get(id);
  const old=remembered[id];
  if(!t && old?.id===id && old.vid===id.slice(3)) {
   t=parseMusicLibrary({v:1,at:1,tracks:[{id:old.vid,title:old.title,artist:old.artist,album:old.album,art:old.art}],songs:[old.vid]}).songs[0];
   if(t){t.youtubeLiked=false;t.duration=Number.isFinite(old.duration)&&old.duration>0?old.duration:0;t.explicit=!!old.explicit;all.set(id,t);}
  }
  if(!t)continue;
  t.phoneLiked=true;t.liked=true;liked.set(id,t);songs.set(id,t);
 }
 return {...snapshot,all:[...all.values()],liked:[...liked.values()],songs:[...songs.values()]};
}
