// @ts-nocheck
// Encrypted, short-lived envelopes. The channel name is public. Only the two clients
// with a matching pairing code can decrypt messages or issue transport commands.
const enc = new TextEncoder();
export function newCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), x => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x & 31]).join('');
}
export async function pairKey(raw) {
  const code = raw.toUpperCase().replace(/[\s-]/g,'');
  if (!/^[A-HJ-NP-Z2-9]{16}$/.test(code)) throw Error('Enter all 16 characters from your Mac.');
  const digest = async label => crypto.subtle.digest('SHA-256',enc.encode(label+code));
  const name = 'fof-pair-'+Array.from(new Uint8Array(await digest('room:')), x=>x.toString(16).padStart(2,'0')).join('');
  const key = await crypto.subtle.importKey('raw',await digest('key:'),'AES-GCM',false,['encrypt','decrypt']);
  const seen = new Set();
  return { name, async seal(data) {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const buf=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(JSON.stringify({data,at:Date.now()})));
    return {iv:[...iv],bytes:[...new Uint8Array(buf)]};
  }, async open(packet) {
    if (!Array.isArray(packet?.iv)||packet.iv.length!==12||!Array.isArray(packet.bytes)||packet.bytes.length>16384) return;
    const nonce=packet.iv.join(',');
    if (seen.has(nonce)) return;
    const buf=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(packet.iv)},key,new Uint8Array(packet.bytes));
    const msg=JSON.parse(new TextDecoder().decode(buf));
    if (!Number.isFinite(msg.at)||Math.abs(Date.now()-msg.at)>30000||seen.has(nonce)) return;
    seen.add(nonce);
    if(seen.size>2048) seen.delete(seen.values().next().value);
    return msg.data;
  }};
}
export async function connect(client,code,receive,status) {
  const codec=await pairKey(code);
  const channel=client.channel(codec.name,{config:{broadcast:{self:false,ack:true}}});
  let active=true, ready=false;
  channel.on('broadcast',{event:'transport'},async ({payload})=>{
    try { const msg=await codec.open(payload); if(active&&msg) await receive(msg); }
    catch { /* ignore malformed or unrelated frames */ }
  });
  channel.subscribe(state=>{ready=state==='SUBSCRIBED';if(active)status(ready);});
  return {
    async send(data){
      if(!ready||!active)return false;
      try {return await channel.send({type:'broadcast',event:'transport',payload:await codec.seal(data)})==='ok';}catch{return false;}
    },
    close(){active=false;return client.removeChannel(channel);}
  };
}
