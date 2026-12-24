// Do not let a delayed cloud read overwrite a more recent explicit heart/unheart.
export function mergeTrackLike(local, remote) {
 if(Number(local?.likeUpdatedAt || 0) > Number(remote?.likeUpdatedAt || 0)) {
   return {...remote, liked:!!local.liked, likedAt:local.likedAt || 0, likeUpdatedAt:local.likeUpdatedAt};
 }
 return remote;
}
// Keep an active search field connected while replacing the surrounding DOM.
// The input retains its IME, selection and keyboard, even while results refresh.
export function replaceViewPreservingInput(view, html) {
 const input=view.ownerDocument.activeElement;
 if(!input?.matches('input')||!view.contains(input)||!input.id||!['search-input','ym-filter','ml-filter','song-filter','pl-filter'].includes(input.id)) {
   view.innerHTML=html;return;
 }
 const template=view.ownerDocument.createElement('template');template.innerHTML=html;
 const replacement=template.content.querySelector('#'+input.id);
 if(!replacement){view.innerHTML=html;return;}
 let old=input,newNode=replacement;
 const path=[];
 while(old!==view && old.parentNode && newNode.parentNode){
  path.push([old,newNode]);old=old.parentNode;newNode=newNode.parentNode;
 }
 if(old!==view||newNode!==template.content||path.some(([a,b])=>a.nodeName!==b.nodeName)){view.innerHTML=html;return;}
 // Keep the field's live text; only replace its non-input siblings and the siblings of its ancestors.
 for(let i=0;i<path.length;i++){
  const [a,b]=path[i],parent=a.parentNode,newParent=b.parentNode;
  for(const sibling of [...parent.childNodes]) if(sibling!==a)sibling.remove();
  const siblings=[...newParent.childNodes],index=siblings.indexOf(b);
  for(const child of siblings.slice(0,index))parent.insertBefore(child,a);
  for(const child of siblings.slice(index+1))parent.appendChild(child);
 }
}

// Metadata similarity cannot establish provider recording identity.
export const isRecordingId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
export function exactRecordingFile(track, files) {
 if(!isRecordingId(track?.vid))return null;
 const matches=files.filter(f=>f.recordingVid===track.vid && (!track.duration||!f.duration||Math.abs(f.duration-track.duration)<=3));
 return matches.length===1?matches[0]:null;
}


// A remote removal is a conflict to review, not authority to erase a device copy.
export function preserveTombstonedLocal(local) {
 return local ? {...local, cloud:false, remoteRemoved:true} : null;
}

// Never upsert over a tombstone. Conditional update cannot revive a row deleted
// between reading it and writing it; an insert conflict fails without retrying as an upsert.
export async function writeActiveRow(client, table, owner, id, data, valid) {
 if(!owner || !await valid())throw Error('Account changed');
 const current=await client.from(table).select('deleted,data,updated_at').eq('user_id',owner).eq('id',id).maybeSingle();
 if(current.error)throw current.error;
 if(current.data?.deleted)throw Error('Cloud removal needs review');
 if(!await valid())throw Error('Account changed');
 const merged=table==='tracks'&&current.data?.data ? mergeTrackLike(current.data.data,data) : data;
 const row={data:merged,deleted:false,updated_at:new Date(Math.max(Date.now(),(Date.parse(current.data?.updated_at)||0)+1)).toISOString()};
 if(current.data){
  let query=client.from(table).update(row).eq('user_id',owner).eq('id',id).eq('deleted',false);
  if(current.data.updated_at)query=query.eq('updated_at',current.data.updated_at);
  const result=await query.select('id');
  if(result.error)throw result.error;
  if(result.data?.length!==1)throw Error('Cloud record changed or was removed');
 }else{
  const result=await client.from(table).insert({user_id:owner,id,...row});
  if(result.error)throw result.error;
 }
 return true;
}

// Keep one account's device library bound to this browser profile. A different
// signed-in identity must use a separate profile; never adopt the existing cache.
export function libraryOwnerAllows(bound, owner) {
 return typeof owner==='string' && owner.length>0 && bound===owner;
}
