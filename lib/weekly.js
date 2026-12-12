// Rank by listening time and rotate artists before repeating one.
export function weekly(tracks,log,now=Date.now()) {
  const scores=new Map();
  for(const {id,s,at} of log){
    if(at>=now-7*86400000 && at<=now && Number.isFinite(s)&&s>0)
      scores.set(id,(scores.get(id)||0)+s);
  }
  const ranked=tracks.filter(t=>scores.has(t.id)).sort((a,b)=>scores.get(b.id)-scores.get(a.id));
  const counts=new Map(), rounds=[];
  for(const t of ranked){
    const name=String(t.artist||'').toLowerCase().trim();
    const rank=counts.get(name)||0;
    if(rank<30)(rounds[rank]??=[]).push(t);
    counts.set(name,rank+1);
  }
  return rounds.flat().slice(0,30);
}
