import assert from 'node:assert/strict';
import {weekly} from '../lib/weekly.js';
const t=['A','a','B','C','D'].map((artist,id)=>({artist,id}));
const log=[120,80,30,900,10].map((s,id)=>({id,at:id===3?-8*86400000:0,s}));
log.push({id:2,at:0,s:120});
assert.deepEqual(weekly(t,log,0).map(t=>t.id),[2,0,4,1]);
assert.deepEqual(weekly(t,[],0),[]);
console.log('Weekly mix passed');
