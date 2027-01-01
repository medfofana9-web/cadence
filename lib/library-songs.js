import { ranked } from './matches.js';
import { fold, metadata } from './search.js';

// Only liked, saved and playlist tracks belong in the synced library; history and
// recommended shelves are discovery data, not saved songs.
export function librarySongs(...sources) {
 return ranked('',sources.flat().filter(t=>t?.id).map(metadata)).map(hit=>hit.track);
}

export function filterLibrarySongs(tracks, query) {
 const q=fold(query);
 if(!q)return tracks;
 return tracks.filter(t=>{
  const fields=[t.title,t.artist,t.album].map(fold), all=fields.join(' ');
  return q.split(' ').every(word=>all.includes(word)||fields.some(f=>f.replace(/ /g,'').includes(word)))
    ||fields.some(f=>f.replace(/ /g,'').includes(q.replace(/ /g,'')));
 });
}
