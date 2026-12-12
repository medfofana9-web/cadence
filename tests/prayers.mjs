import assert from 'node:assert/strict';
import * as prayers from '../lib/prayers.js';
import {readFileSync} from 'node:fs';
process.env.TZ = 'America/Indiana/Indianapolis';
let p = {...prayers.preferences(),enabled:true};
const winter = new Date('2026-12-12T12:00');
const day = prayers.times(winter,p);
assert.deepEqual(day.map(t=>new Date(t.at).getHours()),[6,12,15,17,18]);
assert(prayers.times(winter,{...p,hanafi:true})[2].at>day[2].at);
assert(prayers.times(winter,{...p,mwl:true})[0].at<day[0].at);
for(const date of ['2026-03-07','2026-10-31']) {
 const list=prayers.alerts(p,+new Date(date+'T00:00'));
 assert.equal(list.length,155);
 assert(list.every((t,i)=>!i || t.at>list[i-1].at));
 assert.equal(Math.round((list[6].at-list[1].at)/3600000),24);
 assert.equal(new Date(list[6].at).getHours()-new Date(list[1].at).getHours(),date.includes('03-')?1:-1);
}
assert.equal(prayers.alerts({...p,early:10,selected:['Asr']},+winter)[0].at,day[2].at-600000);
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
let queued,denied=false;
const S={settings:{hdDaily:true}};
globalThis.localStorage={getItem:()=>JSON.stringify(p),setItem(){}};
const schedule=Function('prayers','NATIVE','S','hadith','hdLead','hdRef',source.slice(source.indexOf('let reminderQueue ='),source.indexOf('function hdVoiceSheet()'))+'return hdScheduleDaily;')(prayers,{
 dailyHadith:async ({items})=>{queued=items;return denied?{denied:true,scheduled:0}:{scheduled:items.length}}
},S,{book:async()=>[{n:1,en:'example'}],daily:()=>({n:1,k:'nawawi'})},s=>s,()=>1);
await schedule();
assert.equal(queued.length,60);
assert.equal(queued.filter(x=>x.route.startsWith('hadith')).length,10);
assert.equal(new Set(queued.map(x=>x.at)).size,60);
p.enabled=false;
await schedule(false,true);
assert.equal(queued.length,30);
S.settings.hdDaily=false;
await schedule();
assert.equal(queued.length,0);
p.enabled=true;
denied=true;
assert.equal((await schedule()).denied,true);
