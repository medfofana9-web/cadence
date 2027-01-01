// Local-only regression: use synthetic metadata, no external media/network.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium }=createRequire(import.meta.url)('playwright');
const base=process.env.BASE_URL||'http://127.0.0.1:5184';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
try{
 const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});
 const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!==base)return route.abort();
  if(url.pathname==='/app.js'){
   const response=await route.fetch();
   return route.fulfill({response,body:(await response.text())+`
window.__libraryFixtureReady=()=>S.bootDone;
window.__libraryFixture=()=>{
 const id='abc12345678',other='abc12345679',history='abc12345670';
 musicSnapshot=parseMusicLibrary({v:1,at:1234,tracks:[{id,title:'Sun-Dial',artist:'Nova Reyes',duration:'3:00'},{id:other,title:'Liked track',artist:'Nova Reyes'},{id:history,title:'History only'}],songs:[],liked:[other],playlists:[{title:'Mix',ids:[id]},{title:'Other',ids:[id]}],history:[history]});
 for(const track of musicSnapshot.all)S.ext.set(track.id,track);
 S.tracks.set('local',{id:'local',title:'Local song',artist:'Nova Reyes',category:'Music',duration:180,local:true,cloud:true,edited:true,reviewed:true,addedAt:1234});
 go('stream/songs');
};`});
  }
  return route.continue();
 });
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.__libraryFixtureReady?.(),{timeout:60000});
 await page.evaluate(()=>window.__libraryFixture());
 await page.getByText('Sun-Dial',{exact:true}).first().waitFor();
 const input=page.getByRole('searchbox',{name:'Filter YouTube Music'});
 await input.fill('sundial');
 await page.getByText('Sun-Dial',{exact:true}).first().waitFor();
 await page.waitForFunction(()=>!document.querySelector('#main').textContent.includes('Liked track'));
 assert.equal(await page.getByText('Sun-Dial',{exact:true}).count(),1);
 await input.fill('History only');
 await page.getByText('No songs here.',{exact:true}).waitFor();
 await input.fill('Local song');
 await page.getByText('Local song',{exact:true}).waitFor({timeout:10000});
 await page.evaluate(()=>location.hash='#/artist/Nova%20Reyes');
 await page.getByRole('heading',{name:'Nova Reyes',exact:true}).waitFor();
 await page.getByText('Sun-Dial',{exact:true}).first().waitFor();
 assert.ok(!errors.length,errors.join('\n'));
 console.log('PASS web synced library: playlist-only song, search, dedupe, history excluded, local song, saved artist');
 await context.close();
}finally{await browser.close()}
