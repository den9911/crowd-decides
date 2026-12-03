import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';

async function fixture(t){
 const dataDir=await mkdtemp(join(tmpdir(),'poll-result-markers-'));
 const app=await createApp({dataDir,disableRateLimit:true,appId:'decide'});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+app.server.address().port;
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await new Promise(resolve=>app.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
 return {base,browser};
}
async function create(h,owner,data){
 const response=await owner.request.post(h.base+'/api/polls',{data});assert.equal(response.status(),201,await response.text());return (await response.json()).id;
}
async function vote(h,id,data){
 const context=await h.browser.newContext();
 try{const response=await context.request.post(h.base+'/api/poll/vote',{data:{id,...data}});assert.equal(response.status(),200,await response.text());}
 finally{await context.close();}
}
async function read(h,context,id){
 const response=await context.request.get(h.base+'/api/poll?id='+id);assert.equal(response.status(),200);return response.json();
}
async function markers(page,own,leaders,counts,language){
 await page.locator('.result-line').first().waitFor();
 const actual=await page.locator('.result-line').evaluateAll(rows=>rows.map(row=>({
  own:row.querySelector('small.own')?.textContent??null,
  leader:row.querySelector('small.leader')?.textContent??null,
  count:row.querySelector('progress').value,
  option:row.querySelector('.row span').firstChild.textContent
 })));
 assert.deepEqual(actual.map(x=>x.own),counts.map((_,i)=>own.includes(i)?(language==='ru'?'Ваш голос':'Your vote'):null));
 assert.deepEqual(actual.map(x=>x.leader),counts.map((_,i)=>leaders.includes(i)?(language==='ru'?'Лидер':'Leading'):null));
 assert.deepEqual(actual.map(x=>x.count),counts);
 return actual.map(x=>x.option);
}
async function layout(page){
 for(const [width,zoom] of [[320,1],[400,1.25],[640,2]]){
  await page.setViewportSize({width,height:1200});await page.evaluate(zoom=>{document.documentElement.style.zoom=String(zoom);},zoom);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true,'results '+width+' '+zoom);
  assert.equal(await page.locator('#refresh').isVisible(),true);
 }
 await page.evaluate(()=>{document.documentElement.style.zoom='1';});await page.setViewportSize({width:320,height:800});
}
async function refresh(page){
 await page.locator('#refresh').focus();await page.keyboard.press('Enter');
 await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
}
test('own non-leading ballot, tied leaders, guest and unchanged user labels are distinguishable',async t=>{
 const h=await fixture(t),owner=await h.browser.newContext();
 try{
  const options=['Your vote · Leading '+ 'Я'.repeat(55),'Лидер '+ 'B'.repeat(65),'C'.repeat(80)];
  const id=await create(h,owner,{title:'Различать голос и результат',options});
  await vote(h,id,{choice:1});await vote(h,id,{choice:1});
  const viewer=await h.browser.newContext({locale:'en-US',viewport:{width:320,height:800}});
  try{
   const page=await viewer.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(h.base+'/decide/?poll='+id);await page.locator('.poll-option').first().waitFor();
   assert.equal(await page.locator('.result-line,.own,.leader').count(),0);
   await page.locator('.poll-option').first().focus();await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
   assert.deepEqual(await markers(page,[0],[1],[1,2,0],'en'),options);
   await layout(page);
   await vote(h,id,{choice:0});await refresh(page);
   assert.deepEqual(await markers(page,[0],[0,1],[2,2,0],'en'),options);
   await page.locator('[data-preference="language"][data-value="ru"]').click();
   await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('.result-line'));
   assert.deepEqual(await markers(page,[0],[0,1],[2,2,0],'ru'),options);
   assert.equal((await read(h,viewer,id)).choice,'0');
   assert.equal((await owner.request.post(h.base+'/api/poll/close',{data:{id}})).status(),200);
   await refresh(page);assert.equal(await page.locator('#poll-final-results').isVisible(),true);
   assert.deepEqual(await markers(page,[0],[0,1],[2,2,0],'ru'),options);
   const guest=await h.browser.newContext({locale:'ru-RU',viewport:{width:320,height:800}});
   try{
    const p=await guest.newPage();await p.goto(h.base+'/decide/?poll='+id);
    assert.deepEqual(await markers(p,[],[0,1],[2,2,0],'ru'),options);
    assert.equal(await p.locator('.poll-option,#close,#copy-poll').count(),0);
    assert.equal((await read(h,guest,id)).choice,null);
    await layout(p);
   }finally{await guest.close();}
   assert.deepEqual(errors,[]);
  }finally{await viewer.close();}
 }finally{await owner.close();}
});

test('hidden multiple ballot exposes no leader before close; meeting results preserve the selected slot',async t=>{
 const h=await fixture(t),owner=await h.browser.newContext();
 try{
  const options=['A'.repeat(80),'Б'.repeat(80),'C'.repeat(80)];
  const id=await create(h,owner,{title:'Hidden multiple',mode:'multiple',options,hideResultsUntilClose:true});
  await vote(h,id,{choices:[1]});await vote(h,id,{choices:[1]});
  const viewer=await h.browser.newContext({locale:'ru-RU',viewport:{width:320,height:800},timezoneId:'Europe/Madrid'});
  try{
   const page=await viewer.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(h.base+'/decide/?poll='+id);await page.locator('#multi-vote').waitFor();
   await page.locator('#multi-vote input').first().check();await page.locator('#multi-vote input').last().check();
   await page.locator('#multi-vote button').focus();await page.keyboard.press('Enter');
   await page.locator('#multi-vote').waitFor({state:'detached'});
   assert.equal(await page.locator('#poll-results-hidden').isVisible(),true);
   assert.equal(await page.locator('.result-line,.own,.leader').count(),0);
   const hidden=await read(h,viewer,id);assert.equal(hidden.counts,null);assert.equal(hidden.ballotCount,null);assert.deepEqual(hidden.choice,[0,2]);
   assert.equal((await owner.request.post(h.base+'/api/poll/close',{data:{id}})).status(),200);
   await refresh(page);assert.deepEqual(await markers(page,[0,2],[1],[1,2,1],'ru'),options);
   const visible=await read(h,viewer,id);assert.equal(visible.ballotCount,3);assert.deepEqual(visible.choice,[0,2]);
   await layout(page);
   const first=Math.ceil((Date.now()+86400000)/60000)*60000;
   const meeting=await create(h,owner,{title:'Meeting result',mode:'meeting',expiresAt:first-3600000,slots:[first,first+86400000]});
   await vote(h,meeting,{slot:1});await vote(h,meeting,{slot:1});
   await page.goto(h.base+'/decide/?poll='+meeting);await page.locator('.poll-option').first().waitFor();
   await page.locator('.poll-option').first().focus();await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
   const labels=await markers(page,[0],[1],[1,2],'ru');
   assert.ok(labels[0].includes(new Date(first).toISOString().slice(0,16)+'Z'));
   assert.ok(labels[1].includes(new Date(first+86400000).toISOString().slice(0,16)+'Z'));
   assert.equal((await read(h,viewer,meeting)).choice,'0');
   await layout(page);assert.deepEqual(errors,[]);
  }finally{await viewer.close();}
 }finally{await owner.close();}
});
