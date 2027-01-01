import { librarySongs } from './library-songs.js';
// The desktop sends metadata only. Never accept media URLs or credentials from this file.
export function parseMusicLibrary(input){
 if(input?.v!==1||!Number.isFinite(input.at)||!Array.isArray(input.tracks)||!Array.isArray(input.songs))throw Error('Unsupported music library');
 const map=new Map(),text=value=>typeof value==='string'?value.slice(0,500):'';
 for(const row of input.tracks){
  if(typeof row?.id!=='string'||!/^[\w-]{11}$/.test(row.id)||map.has(row.id))continue;
  const vid=row.id,art=text(row.art),duration=text(row.duration);
  map.set(vid,{id:'ym-'+vid,vid,kind:'ytmusic',category:'Music',ext:true,title:text(row.title)||'Untitled',
   artist:text(row.artist)||'Unknown artist',album:text(row.album),year:text(row.year),explicit:!!row.explicit,
   duration:/^(?:\d+:){1,2}\d{1,2}$/.test(duration)?duration.split(':').reduce((n,x)=>n*60+Number(x),0):0,
   art:/^https:\/\/(?:[\w-]+\.)*(?:ytimg\.com|googleusercontent\.com|ggpht\.com)\//.test(art)?art:'https://i.ytimg.com/vi/'+vid+'/hqdefault.jpg'});
 }
 const rows=ids=>Array.isArray(ids)?ids.map(id=>map.get(id)).filter(Boolean):[];
 const lists=items=>Array.isArray(items)?items.map(p=>({title:text(p?.title)||'Playlist',tracks:rows(p?.ids)})):[];
 const liked=rows(input.liked);
 for(const t of liked)t.liked=true;
 // Keep the original saved set separate: removing a like must not remove a playlist track.
 const saved=rows(input.songs),playlists=lists(input.playlists);
 return {at:input.at,all:[...map.values()],saved,get songs(){return librarySongs(saved,this.liked,...playlists.map(p=>p.tracks))},liked,history:rows(input.history),playlists,shelves:lists(input.shelves),skipped:Number(input.skipped)||0};
}
