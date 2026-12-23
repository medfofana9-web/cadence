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
