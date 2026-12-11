import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';

async function fixture(t){
 const dataDir=await mkdtemp(join(tmpdir(),'poll-motion-reconcile-'));
 let now=Date.now();
 const app=await createApp({dataDir,disableRateLimit:true,appId:'decide',pollNow:()=>now});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await new Promise(resolve=>app.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
 return {base:'http://127.0.0.1:'+app.server.address().port,browser,get now(){return now;},set now(value){now=value;}};
}
async function create(h,owner,extra={}){
 const response=await owner.request.post(h.base+'/api/polls',{data:{title:'Stable decision',options:['Zulu','Alpha','Middle'],hideResultsUntilClose:true,...extra}});
 assert.equal(response.status(),201,await response.text());return (await response.json()).id;
}
async function vote(h,id,choice){
 const voter=await h.browser.newContext();
 try{const response=await voter.request.post(h.base+'/api/poll/vote',{data:{id,choice}});assert.equal(response.status(),200,await response.text());}
 finally{await voter.close();}
}
async function view(h,context,id){
 const response=await context.request.get(h.base+'/api/poll?id='+id);assert.equal(response.status(),200);return response.json();
}
function gate(){
 let open,reach;
 const hold=new Promise(resolve=>{open=resolve;}),ready=new Promise(resolve=>{reach=resolve;});
 return {hold,ready,open,reach};
}
async function disableMotion(context){
 await context.addInitScript(()=>{
  Object.defineProperty(Element.prototype,'animate',{value:undefined,configurable:true});
  Object.defineProperty(document,'startViewTransition',{value:undefined,configurable:true});
  Object.defineProperty(navigator,'clipboard',{value:{writeText:()=>new Promise(resolve=>{window.finishCopy=resolve;})},configurable:true});
 });
}
async function contrastAndMotion(page,selectors){
 const styles=await page.evaluate(selectors=>{
  const lum=rgb=>{const values=rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(v=>{const x=Number(v)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return .2126*values[0]+.7152*values[1]+.0722*values[2];};
  return selectors.flatMap(selector=>[...document.querySelectorAll(selector)].map(el=>{
   const style=getComputedStyle(el);let node=el,bg=style.backgroundColor;
   while(node.parentElement&&(bg==='transparent'||bg==='rgba(0, 0, 0, 0)')){node=node.parentElement;bg=getComputedStyle(node).backgroundColor;}
   const a=lum(style.color),b=lum(bg);
   return {selector,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),animation:style.animationName,transition:style.transitionDuration};
  }));
 },selectors);
 assert.ok(styles.length>=selectors.length,JSON.stringify(styles));
 assert.ok(styles.every(s=>s.ratio>=4.5&&s.animation==='none'&&s.transition==='0s'),JSON.stringify(styles));
}
async function themes(page,selectors){
 for(const theme of ['light','dark','system']){
  await page.locator('[data-preference="theme"][data-value="'+theme+'"]').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),theme==='system'?'dark':theme);
  await contrastAndMotion(page,selectors);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).scrollbarWidth),'thin');
 }
}
async function layout(page){
 for(const [width,zoom] of [[320,1],[640,2]]){
  await page.setViewportSize({width,height:1200});
  await page.evaluate(z=>{document.documentElement.style.zoom=String(z);},zoom);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'width '+width+' zoom '+zoom);
  assert.equal(await page.locator('#refresh').isVisible(),true);
 }
 await page.evaluate(()=>{document.documentElement.style.zoom='1';});
 await page.setViewportSize({width:320,height:800});
}
async function finalRows(page,counts){
 await page.locator('#poll-final-results').waitFor();
 assert.deepEqual(await page.locator('#poll-final-results progress').evaluateAll(nodes=>nodes.map(n=>n.value)),counts);
 assert.equal(await page.locator('#close,.poll-option,#multi-vote,#poll-results-hidden').count(),0);
 assert.equal(await page.locator('#poll-share-panel').count(),0);
}
test('close exposes a readable pending status and reconciles a focused share panel without losing keyboard focus',async t=>{
 const h=await fixture(t);
 const owner=await h.browser.newContext({locale:'en-US',viewport:{width:320,height:800},reducedMotion:'reduce',colorScheme:'dark'});
 try{
  await disableMotion(owner);
  const id=await create(h,owner);await vote(h,id,1);
  const page=await owner.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(h.base+'/decide/?poll='+id);await page.locator('#close').waitFor();
  await page.evaluate(()=>{window.documentToken=42;});
  let posts=0;const post=gate(),get=gate();
  await page.route('**/api/poll/close',async route=>{
   posts++;const response=await route.fetch();post.reach(response.status());await post.hold;await route.fulfill({response});
  });
  await page.route('**/api/poll?id=*',async route=>{
   const response=await route.fetch();get.reach(response.status());await get.hold;await route.fulfill({response});
  });
  try{
   await page.locator('#close').focus();await page.keyboard.press('Enter');
   assert.equal(await post.ready,200);
   const status=page.locator('#poll-feedback');
   assert.equal(await status.getAttribute('role'),'status');assert.equal(await status.innerText(),'Closing poll…');
   assert.equal(await page.locator('#poll-final-results,.result-line').count(),0);
   assert.equal(await page.locator('#poll-results-hidden').isVisible(),true);
   assert.equal(await page.locator('#refresh:enabled,#close:enabled,.poll-option:enabled').count(),0);
   await themes(page,['#poll-feedback','#poll-results-hidden p']);
   await page.locator('#share').focus();await page.keyboard.press('Enter');
   await page.locator('#poll-copy-link').waitFor();
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>typeof window.finishCopy==='function');
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'poll-copy-link');
   post.open();assert.equal(await get.ready,200);
   assert.equal(await status.innerText(),'Closing poll…');
   assert.equal(await page.locator('#poll-final-results,.result-line').count(),0);
   assert.equal(posts,1);
  }finally{post.open();get.open();}
  await finalRows(page,[0,1,0]);
  await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
  assert.equal(await page.locator('#poll-feedback').count(),0);
  assert.equal(await page.evaluate(()=>window.documentToken),42);
  await page.evaluate(()=>window.finishCopy());
  assert.equal(await page.locator('#poll-share-panel,#poll-share-status').count(),0);
  await themes(page,['#poll-final-heading','#poll-closed-notice p','.result-line strong','.result-line small']);
  await layout(page);
  assert.equal((await view(h,owner,id)).closed,true);assert.equal(posts,1);
  await page.unroute('**/api/poll/close');await page.unroute('**/api/poll?id=*');
  await page.locator('[data-preference="language"][data-value="ru"]').click();
  await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('#poll-final-results'));
  await finalRows(page,[0,1,0]);assert.deepEqual(errors,[]);
 }finally{await owner.close();}
});

test('unknown close remains textual in RU; delayed reconciliation does not steal focus from theme controls',async t=>{
 const h=await fixture(t);
 const owner=await h.browser.newContext({locale:'ru-RU',viewport:{width:320,height:800},reducedMotion:'reduce',colorScheme:'dark'});
 try{
  await disableMotion(owner);
  const id=await create(h,owner);await vote(h,id,2);
  const page=await owner.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(h.base+'/decide/?poll='+id);await page.locator('#close').waitFor();
  let posts=0;const post=gate();
  await page.route('**/api/poll/close',async route=>{posts++;const response=await route.fetch();post.reach(response.status());await post.hold;await route.abort('failed');});
  await page.route('**/api/poll?id=*',route=>route.abort('failed'));
  try{
   await page.locator('#close').focus();await page.keyboard.press('Enter');assert.equal(await post.ready,200);
   assert.equal(await page.locator('#poll-feedback').innerText(),'Завершение опроса…');
   await themes(page,['#poll-feedback','#poll-results-hidden p']);
   assert.equal(await page.locator('#poll-final-results,.result-line').count(),0);
  }finally{post.open();}
  await page.locator('#poll-feedback').filter({hasText:'Результат завершения не подтверждён.'}).waitFor();
  assert.equal(await page.locator('#refresh').isEnabled(),true);
  assert.equal(await page.locator('#close,.poll-option:enabled,#poll-final-results').count(),0);
  await themes(page,['#poll-feedback','#poll-results-hidden p']);await layout(page);
  assert.equal(posts,1);
  await page.unroute('**/api/poll/close');await page.unroute('**/api/poll?id=*');
  const get=gate();
  await page.route('**/api/poll?id=*',async route=>{const response=await route.fetch();get.reach(response.status());await get.hold;await route.fulfill({response});});
  try{
   await page.locator('#refresh').focus();await page.keyboard.press('Enter');assert.equal(await get.ready,200);
   const theme=page.locator('[data-preference="theme"][data-value="light"]');
   await theme.focus();await page.keyboard.press('Enter');
   assert.equal(await page.evaluate(()=>document.activeElement?.dataset.value),'light');
  }finally{get.open();}
  await finalRows(page,[0,0,1]);
  assert.equal(await page.evaluate(()=>document.activeElement?.dataset.value),'light');
  await page.unroute('**/api/poll?id=*');
  await themes(page,['#poll-final-heading','#poll-closed-notice p','.result-line strong','.result-line small']);
  await layout(page);assert.equal(posts,1);assert.equal((await view(h,owner,id)).closed,true);
  await page.goto('about:blank');await page.goto(h.base+'/decide/?poll='+id);await finalRows(page,[0,0,1]);
  assert.deepEqual(errors,[]);
 }finally{await owner.close();}
});

test('matched Chromium close and lost-ACK reconciliation record actual counters without motion',async t=>{
 const h=await fixture(t),owner=await h.browser.newContext({locale:'en-US',viewport:{width:320,height:800},reducedMotion:'reduce',colorScheme:'dark'});
 try{
  await disableMotion(owner);
  const page=await owner.newPage(),samples={};
  const cdp=await owner.newCDPSession(page);await cdp.send('Performance.enable');
  async function metrics(){return Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));}
  for(const name of ['confirmed','reconciled']){
   const id=await create(h,owner);await vote(h,id,1);
   await page.goto(h.base+'/decide/?poll='+id);await page.locator('#close').waitFor();
   if(name==='reconciled')await page.route('**/api/poll/close',async route=>{const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');});
   await page.locator('#close').focus();
   const before=await metrics();
   await page.keyboard.press('Enter');await finalRows(page,[0,1,0]);
   await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
   if(name==='reconciled')await page.locator('#poll-feedback').filter({hasText:'The server state was refreshed.'}).waitFor();
   await page.evaluate(()=>document.documentElement.scrollWidth);
   const after=await metrics();
   samples[name]=Object.fromEntries(['TaskDuration','ScriptDuration','LayoutCount','RecalcStyleCount'].map(key=>{
    assert.ok(Number.isFinite(before[key])&&Number.isFinite(after[key])&&after[key]>=before[key],key);
    return [key,after[key]-before[key]];
   }));
   if(name==='reconciled')await page.unroute('**/api/poll/close');
   assert.equal((await view(h,owner,id)).closed,true);
   await contrastAndMotion(page,['#poll-final-heading','.result-line strong']);
  }
  t.diagnostic(JSON.stringify({scenario:'matched three-option keyboard close; normal response versus lost ACK with authoritative GET',units:{TaskDuration:'s',ScriptDuration:'s',LayoutCount:'count',RecalcStyleCount:'count'},...samples}));
  await cdp.detach();
 }finally{await owner.close();}
});

test('vote reconciliation removes obsolete share disclosure; expiry and locale reload retain authoritative result under reduced motion',async t=>{
 const h=await fixture(t),owner=await h.browser.newContext(),viewer=await h.browser.newContext({locale:'en-US',viewport:{width:320,height:800},reducedMotion:'reduce',colorScheme:'dark'});
 try{
  const deadline=Math.ceil((h.now+86400000)/60000)*60000;
  const id=await create(h,owner,{expiresAt:deadline,hideResultsUntilClose:false});
  await disableMotion(viewer);
  const page=await viewer.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(h.base+'/decide/?poll='+id);await page.locator('.poll-option').first().waitFor();
  const get=gate();let posts=0;
  await page.route('**/api/poll/vote',async route=>{posts++;await route.continue();});
  await page.route('**/api/poll?id=*',async route=>{const response=await route.fetch();get.reach(response.status());await get.hold;await route.fulfill({response});});
  try{
   await page.locator('.poll-option').first().focus();await page.keyboard.press('Enter');assert.equal(await get.ready,200);
   assert.equal(await page.locator('.result-line,.own,.leader').count(),0);
   assert.equal(await page.locator('.poll-option:enabled,#refresh:enabled').count(),0);
   await page.locator('#share').focus();await page.keyboard.press('Enter');await page.locator('#poll-copy-link').waitFor();
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'poll-copy-link');
  }finally{get.open();}
  await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
  assert.equal(await page.locator('#poll-share-panel').count(),0);
  assert.deepEqual(await page.locator('.result-line progress').evaluateAll(nodes=>nodes.map(n=>n.value)),[1,0,0]);
  await contrastAndMotion(page,['.result-line strong','.result-line small']);
  await page.unroute('**/api/poll?id=*');
  h.now=deadline;
  await page.locator('#share').focus();await page.keyboard.press('Enter');await page.locator('#poll-copy-link').waitFor();
  await page.locator('#refresh').focus();await page.keyboard.press('Enter');
  await finalRows(page,[1,0,0]);
  await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
  assert.equal(posts,1);
  await page.locator('[data-preference="language"][data-value="ru"]').click();
  await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('#poll-final-results'));
  await finalRows(page,[1,0,0]);
  await page.reload();await finalRows(page,[1,0,0]);
  assert.equal((await view(h,viewer,id)).choice,'0');assert.equal(posts,1);
  assert.deepEqual(errors,[]);
 }finally{await viewer.close();await owner.close();}
});
