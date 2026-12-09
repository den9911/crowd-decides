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
   await page.reload();await page.locator('.result-line').first().waitFor();
   assert.equal(await page.locator('html').getAttribute('lang'),'ru');
   assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('minute:preferences')).language),'ru');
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
   await page.locator('[data-preference="language"][data-value="en"]').click();
   await page.waitForFunction(()=>document.documentElement.lang==='en'&&document.querySelector('.result-line'));
   const english=await markers(page,[0],[1],[1,2],'en');
   assert.ok(english[0].includes(new Date(first).toISOString().slice(0,16)+'Z'));
   assert.ok(english[1].includes(new Date(first+86400000).toISOString().slice(0,16)+'Z'));
   assert.equal((await read(h,viewer,meeting)).choice,'0');
   await layout(page);assert.deepEqual(errors,[]);
  }finally{await viewer.close();}
 }finally{await owner.close();}
});

test('result markers retain readable semantic colors and guest voting with denied local storage',async t=>{
 const h=await fixture(t),owner=await h.browser.newContext();
 const viewer=await h.browser.newContext({locale:'ru-RU',viewport:{width:320,height:800},colorScheme:'dark',reducedMotion:'reduce'});
 try{
  const options=['Ваш голос '+ 'Я'.repeat(65),'Leading '+ 'B'.repeat(65)];
  const id=await create(h,owner,{title:'Theme results',options});
  await vote(h,id,{choice:1});await vote(h,id,{choice:1});
  await viewer.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Denied','SecurityError');}}));
  const page=await viewer.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(h.base+'/decide/?poll='+id);await page.locator('.poll-option').first().waitFor();
  await page.locator('.poll-option').first().focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
  const colors=[];
  for(const theme of ['light','dark','system']){
   await page.locator('[data-preference="theme"][data-value="'+theme+'"]').click();
   assert.equal(await page.locator('html').getAttribute('data-theme'),theme==='system'?'dark':theme);
   assert.equal(await page.locator('[data-preference="theme"][data-value="'+theme+'"]').getAttribute('aria-pressed'),'true');
   assert.deepEqual(await markers(page,[0],[1],[1,2],'ru'),options);
   const styles=await page.evaluate(()=>{
    const lum=rgb=>{const values=rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(v=>{const x=Number(v)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return .2126*values[0]+.7152*values[1]+.0722*values[2];};
    const panel=getComputedStyle(document.querySelector('#published-poll'));
    const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
    const markers=[...document.querySelectorAll('.result-line small')].map(el=>({ratio:contrast(getComputedStyle(el).color,panel.backgroundColor),color:getComputedStyle(el).color}));
    const progress=[...document.querySelectorAll('.result-line progress')].map(el=>({accent:getComputedStyle(el).accentColor,animation:getComputedStyle(el).animationName,transition:getComputedStyle(el).transitionDuration}));
    const root=getComputedStyle(document.documentElement);
    return {markers,progress,muted:panel.getPropertyValue('--muted').trim(),focus:panel.getPropertyValue('--focus').trim(),width:root.scrollbarWidth,color:root.scrollbarColor};
   });
   assert.equal(styles.markers.length,2);
   assert.ok(styles.markers.every(m=>m.ratio>=4.5),JSON.stringify(styles));
   assert.ok(styles.progress.every(p=>p.accent!=='auto'&&p.animation==='none'&&p.transition==='0s'),JSON.stringify(styles));
   assert.equal(styles.width,'thin');assert.notEqual(styles.color,'auto');colors.push(styles.color);
   assert.equal(await page.locator('#close,#copy-poll').count(),0);
   await layout(page);
  }
  assert.notEqual(colors[0],colors[1]);assert.equal(colors[1],colors[2]);
  await page.emulateMedia({colorScheme:'light'});await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
  assert.deepEqual(await markers(page,[0],[1],[1,2],'ru'),options);
  await refresh(page);
  assert.deepEqual(await markers(page,[0],[1],[1,2],'ru'),options);
  const poll=await read(h,viewer,id);assert.equal(poll.choice,'0');assert.equal(poll.isOwner,false);
  assert.deepEqual(errors,[]);
 }finally{await viewer.close();await owner.close();}
});

test('single vote results wait for both POST and authoritative GET; a rejected vote never gains an own marker',async t=>{
 const h=await fixture(t),owner=await h.browser.newContext();
 const viewer=await h.browser.newContext({locale:'en-US',viewport:{width:320,height:800}});
 try{
  const options=['Alpha','Beta'];
  const id=await create(h,owner,{title:'Confirmed results',options});
  await vote(h,id,{choice:1});await vote(h,id,{choice:1});
  const page=await viewer.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(h.base+'/decide/?poll='+id);await page.locator('.poll-option').first().waitFor();
  let posts=0,releasePost,releaseGet,postReached,getReached;
  const postGate=new Promise(r=>{releasePost=r;}),getGate=new Promise(r=>{releaseGet=r;});
  const postReady=new Promise(r=>{postReached=r;}),getReady=new Promise(r=>{getReached=r;});
  await page.route('**/api/poll/vote',async route=>{
   posts++;const committed=await route.fetch();postReached(committed.status());await postGate;await route.fulfill({response:committed});
  });
  await page.route('**/api/poll?id=*',async route=>{
   const response=await route.fetch();getReached(response.status());await getGate;await route.fulfill({response});
  });
  try{
   await page.locator('.poll-option').first().focus();await page.keyboard.press('Enter');
   assert.equal(await postReady,200);
   assert.equal(await page.locator('.poll-option:enabled,#refresh:enabled').count(),0);
   assert.equal(await page.locator('.result-line,.own,.leader').count(),0);
   await page.keyboard.press('Enter');
   assert.equal(posts,1);
   releasePost();assert.equal(await getReady,200);
   assert.equal(await page.locator('.result-line,.own,.leader').count(),0);
   assert.equal(await page.locator('.poll-option:enabled,#refresh:enabled').count(),0);
  }finally{releasePost();releaseGet();}
  await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
  assert.deepEqual(await markers(page,[0],[1],[1,2],'en'),options);
  assert.equal(posts,1);
  await page.unroute('**/api/poll/vote');await page.unroute('**/api/poll?id=*');
  await refresh(page);assert.deepEqual(await markers(page,[0],[1],[1,2],'en'),options);
  const closed=await create(h,owner,{title:'Rejected vote',options});
  await page.goto(h.base+'/decide/?poll='+closed);await page.locator('.poll-option').first().waitFor();
  assert.equal((await owner.request.post(h.base+'/api/poll/close',{data:{id:closed}})).status(),200);
  let rejected;
  await page.route('**/api/poll/vote',async route=>{posts++;const response=await route.fetch();rejected=response.status();await route.fulfill({response});});
  await page.locator('.poll-option').first().focus();await page.keyboard.press('Enter');
  await page.locator('#poll-feedback').waitFor();
  assert.equal(rejected,409);assert.equal(posts,2);
  assert.deepEqual(await markers(page,[],[],[0,0],'en'),options);
  assert.equal(await page.locator('#poll-empty-results').isVisible(),true);
  assert.equal(await page.locator('.poll-option').count(),0);
  assert.equal(await page.evaluate(()=>document.activeElement?.classList.contains('poll-title')),true);
  assert.equal((await read(h,viewer,closed)).choice,null);
  assert.deepEqual(errors,[]);
 }finally{await viewer.close();await owner.close();}
});


test('confirmed chart preserves non-ranked source order across ties, refresh, locale and navigation without animation API',async t=>{
 const h=await fixture(t),owner=await h.browser.newContext();
 const viewer=await h.browser.newContext({locale:'en-US',reducedMotion:'reduce'});
 try{
  const options=['Zulu','Alpha','Middle'];
  const id=await create(h,owner,{title:'Source order',options});
  await vote(h,id,{choice:2});await vote(h,id,{choice:2});await vote(h,id,{choice:1});
  await viewer.addInitScript(()=>{Object.defineProperty(Element.prototype,'animate',{value:undefined,configurable:true});});
  const page=await viewer.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const url=h.base+'/decide/?poll='+id;
  await page.goto(url);await page.locator('.poll-option').first().waitFor();
  assert.equal(await page.locator('.result-line').count(),0);
  await page.locator('.poll-option').first().focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
  assert.deepEqual(await markers(page,[0],[2],[1,1,2],'en'),options);
  const staticChart=await page.locator('.result-line progress').evaluateAll(nodes=>nodes.every(node=>{
   const style=getComputedStyle(node);return style.animationName==='none'&&style.transitionDuration==='0s';
  }));
  assert.equal(staticChart,true);
  await vote(h,id,{choice:0});await refresh(page);
  assert.deepEqual(await markers(page,[0],[0,2],[2,1,2],'en'),options);
  await vote(h,id,{choice:1});await refresh(page);
  assert.deepEqual(await markers(page,[0],[0,1,2],[2,2,2],'en'),options);
  await page.locator('[data-preference="language"][data-value="ru"]').click();
  await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('.result-line'));
  assert.deepEqual(await markers(page,[0],[0,1,2],[2,2,2],'ru'),options);
  await page.goto('about:blank');await page.goto(url);
  assert.deepEqual(await markers(page,[0],[0,1,2],[2,2,2],'ru'),options);
  await page.reload();
  assert.deepEqual(await markers(page,[0],[0,1,2],[2,2,2],'ru'),options);
  assert.equal((await read(h,viewer,id)).choice,'0');
  assert.deepEqual(errors,[]);
 }finally{await viewer.close();await owner.close();}
});


test('chart refresh records comparable Chromium performance counters before and after a leader change',async t=>{
 const h=await fixture(t),owner=await h.browser.newContext(),viewer=await h.browser.newContext({locale:'en-US',reducedMotion:'reduce'});
 try{
  const options=['Zulu','Alpha','Middle'];
  const id=await create(h,owner,{title:'Performance fixture',options});
  await vote(h,id,{choice:1});
  const page=await viewer.newPage();
  await page.goto(h.base+'/decide/?poll='+id);await page.locator('.poll-option').first().waitFor();
  await page.locator('.poll-option').first().focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
  assert.deepEqual(await markers(page,[0],[0,1],[1,1,0],'en'),options);
  const cdp=await viewer.newCDPSession(page);await cdp.send('Performance.enable');
  async function sample(expected,leaders){
   const before=Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
   await refresh(page);assert.deepEqual(await markers(page,[0],leaders,expected,'en'),options);
   const after=Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
   const delta={};
   for(const name of ['TaskDuration','ScriptDuration','LayoutCount','RecalcStyleCount']){
    assert.ok(Number.isFinite(before[name])&&Number.isFinite(after[name]),name);
    delta[name]=after[name]-before[name];assert.ok(delta[name]>=0,name);
   }
   return delta;
  }
  const unchanged=await sample([1,1,0],[0,1]);
  await vote(h,id,{choice:2});await vote(h,id,{choice:2});
  const changed=await sample([1,1,2],[2]);
  t.diagnostic(JSON.stringify({scenario:'keyboard refresh, three result rows, same Chromium page',units:{TaskDuration:'seconds',ScriptDuration:'seconds',LayoutCount:'count',RecalcStyleCount:'count'},unchanged,changed}));
  await cdp.detach();
 }finally{await viewer.close();await owner.close();}
});


test('six source-ordered results stay readable and keyboard-operable through delayed and failed refresh without motion APIs',async t=>{
 const h=await fixture(t),owner=await h.browser.newContext();
 const viewer=await h.browser.newContext({locale:'en-US',viewport:{width:320,height:800},reducedMotion:'reduce',colorScheme:'dark'});
 try{
  const options=['Zulu','Alpha','Middle','Delta','Echo','Beta'];
  const id=await create(h,owner,{title:'Six stable choices',options});
  await vote(h,id,{choice:4});await vote(h,id,{choice:4});await vote(h,id,{choice:1});
  await viewer.addInitScript(()=>{
   Object.defineProperty(Element.prototype,'animate',{value:undefined,configurable:true});
   Object.defineProperty(document,'startViewTransition',{value:undefined,configurable:true});
  });
  const page=await viewer.newPage(),errors=[];let posts=0;
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/api/poll/vote'))posts++;});
  await page.goto(h.base+'/decide/?poll='+id);await page.locator('.poll-option').first().waitFor();
  await page.locator('.poll-option').first().focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
  assert.deepEqual(await markers(page,[0],[4],[1,1,0,0,2,0],'en'),options);
  assert.equal(await page.evaluate(()=>typeof document.startViewTransition==='undefined'&&typeof Element.prototype.animate==='undefined'),true);
  const cdp=await viewer.newCDPSession(page);await cdp.send('Performance.enable');
  async function sample(counts,leaders){
   const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
   const before=await metrics();
   await refresh(page);assert.deepEqual(await markers(page,[0],leaders,counts,'en'),options);
   const after=await metrics();
   return Object.fromEntries(['TaskDuration','ScriptDuration','LayoutCount','RecalcStyleCount'].map(name=>{
    assert.ok(Number.isFinite(before[name])&&Number.isFinite(after[name])&&after[name]>=before[name],name);
    return [name,after[name]-before[name]];
   }));
  }
  const unchanged=await sample([1,1,0,0,2,0],[4]);
  for(let n=0;n<3;n++)await vote(h,id,{choice:3});
  const changed=await sample([1,1,0,3,2,0],[3]);
  const repeated=await sample([1,1,0,3,2,0],[3]);
  t.diagnostic(JSON.stringify({scenario:'six source-ordered rows; unchanged, changed leader, repeated keyboard refresh',units:{TaskDuration:'seconds',ScriptDuration:'seconds',LayoutCount:'count',RecalcStyleCount:'count'},unchanged,changed,repeated}));
  await cdp.detach();
  for(const theme of ['light','dark','system']){
   await page.locator('[data-preference="theme"][data-value="'+theme+'"]').click();
   assert.deepEqual(await markers(page,[0],[3],[1,1,0,3,2,0],'en'),options);
   const styles=await page.evaluate(()=>{
    const lum=rgb=>{const values=rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(v=>{const x=Number(v)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return .2126*values[0]+.7152*values[1]+.0722*values[2];};
    const bg=lum(getComputedStyle(document.querySelector('#published-poll')).backgroundColor);
    const ratios=[...document.querySelectorAll('.result-line small,.result-line strong')].map(el=>{const fg=lum(getComputedStyle(el).color);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);});
    const still=[...document.querySelectorAll('.result-line,.result-line progress')].every(el=>{const s=getComputedStyle(el);return s.animationName==='none'&&s.transitionDuration==='0s';});
    return {ratios,still};
   });
   assert.ok(styles.ratios.length>=8&&styles.ratios.every(ratio=>ratio>=4.5),JSON.stringify(styles));
   assert.equal(styles.still,true);
   await layout(page);
  }
  // An interrupted refresh cannot display a guessed ordering or submit another vote.
  let reached,release;
  const ready=new Promise(r=>{reached=r;}),hold=new Promise(r=>{release=r;});
  await page.route('**/api/poll?id=*',async route=>{reached();await hold;await route.abort('failed');});
  try{
   await page.locator('#refresh').focus();await page.keyboard.press('Enter');await ready;
   assert.equal(await page.locator('#app [aria-busy="true"]').isVisible(),true);
   assert.equal(await page.locator('.result-line,.own,.leader').count(),0);
   await page.keyboard.press('Enter');
   assert.equal(posts,1);
  }finally{release();}
  const retry=page.locator('#retry-poll');await retry.waitFor();
  await page.waitForFunction(()=>document.activeElement?.id==='retry-poll');
  await page.unroute('**/api/poll?id=*');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
  assert.deepEqual(await markers(page,[0],[3],[1,1,0,3,2,0],'en'),options);
  assert.equal((await read(h,viewer,id)).choice,'0');assert.equal(posts,1);
  assert.deepEqual(errors,[]);
 }finally{await viewer.close();await owner.close();}
});
