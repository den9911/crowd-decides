import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';

async function fixture(t){
 const dataDir=await mkdtemp(join(tmpdir(),'poll-transition-'));
 const now=Date.parse('2027-10-30T12:00:00Z');
 const app=await createApp({dataDir,disableRateLimit:true,appId:'decide',pollNow:()=>now});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await new Promise(resolve=>app.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
 return {base:'http://127.0.0.1:'+app.server.address().port,browser,now,app};
}

test('meeting deadline error is described at keyboard focus; preview remains readable and static without optional motion APIs',async t=>{
 const h=await fixture(t);
 const context=await h.browser.newContext({locale:'en-US',timezoneId:'Europe/Madrid',viewport:{width:320,height:800},reducedMotion:'reduce',colorScheme:'dark'});
 try{
  await context.addInitScript(()=>{
   Object.defineProperty(Element.prototype,'animate',{value:undefined,configurable:true});
   Object.defineProperty(document,'startViewTransition',{value:undefined,configurable:true});
  });
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date(h.now));
  await page.goto(h.base+'/decide/');await page.locator('#create-poll').waitFor();
  const mode=value=>page.locator('input[name="mode"][value="'+value+'"]');
  const deadline=page.locator('#poll-deadline'),preview=page.locator('#meeting-slots-preview');
  const submit=page.locator('#create-poll button[type="submit"]');
  await page.locator('input[name="title"]').fill('Choose a workshop date');
  await page.locator('textarea[name="options"]').fill('Zulu\nAlpha');
  await mode('meeting').focus();await page.keyboard.press('Space');
  await page.locator('textarea[name="slots"]').fill('2027-11-02T10:00\n2027-10-31T02:00');
  await deadline.fill('2027-10-31T03:00');
  await submit.focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.activeElement?.id==='poll-deadline');
  assert.match(await deadline.getAttribute('aria-describedby'),/\bmeeting-slots-preview\b/);
  assert.match(await preview.innerText(),/Set a voting deadline before the earliest meeting time/);
  assert.equal(h.app.db.prepare('SELECT COUNT(*) n FROM polls').get().n,0);
  await deadline.fill('2027-10-31T00:30');
  assert.doesNotMatch(await preview.innerText(),/Set a voting deadline/);
  const cdp=await context.newCDPSession(page);await cdp.send('Performance.enable');
  async function sample(value,visible){
   const before=Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
   await mode(value).focus();await page.keyboard.press('Space');
   assert.equal(await preview.isVisible(),visible);
   assert.equal(await page.evaluate(()=>document.activeElement?.value),value);
   const after=Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
   const delta={};
   for(const name of ['TaskDuration','ScriptDuration','LayoutCount','RecalcStyleCount']){
    assert.ok(Number.isFinite(before[name])&&Number.isFinite(after[name]),name);
    delta[name]=after[name]-before[name];assert.ok(delta[name]>=0,name);
   }
   return delta;
  }
  const hide=await sample('single',false);
  assert.doesNotMatch(await deadline.getAttribute('aria-describedby'),/meeting-slots-preview/);
  const show=await sample('meeting',true);
  assert.match(await deadline.getAttribute('aria-describedby'),/meeting-slots-preview/);
  t.diagnostic(JSON.stringify({scenario:'keyboard preview hide/show',units:{TaskDuration:'s',ScriptDuration:'s',LayoutCount:'count',RecalcStyleCount:'count'},hide,show}));
  await cdp.detach();
  await page.locator('[data-preference="language"][data-value="ru"]').click();
  await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('#meeting-slots-preview'));
  await deadline.fill('2027-10-31T03:00');
  assert.match(await preview.innerText(),/Укажите дедлайн голосования раньше первой встречи/);
  const colors=[];
  for(const theme of ['light','dark','system']){
   await page.locator('[data-preference="theme"][data-value="'+theme+'"]').click();
   assert.equal(await page.locator('html').getAttribute('data-theme'),theme==='system'?'dark':theme);
   const style=await page.evaluate(()=>{
    const lum=rgb=>{const values=rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(v=>{const x=Number(v)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return .2126*values[0]+.7152*values[1]+.0722*values[2];};
    const panel=getComputedStyle(document.querySelector('#create-poll')),root=getComputedStyle(document.documentElement);
    const previews=['#meeting-slots-preview','#poll-deadline-preview'].map(id=>{
     const p=getComputedStyle(document.querySelector(id)),a=lum(p.color),b=lum(panel.backgroundColor);
     return {contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),animation:p.animationName,transition:p.transitionDuration};
    });
    return {previews,width:root.scrollbarWidth,color:root.scrollbarColor};
   });
   assert.ok(style.previews.every(p=>p.contrast>=4.5&&p.animation==='none'&&p.transition==='0s'),JSON.stringify(style));
   assert.equal(style.width,'thin');assert.notEqual(style.color,'auto');colors.push(style.color);
   for(const [width,zoom] of [[320,1],[400,1.25],[640,2]]){
    await page.setViewportSize({width,height:1200});await page.evaluate(z=>{document.documentElement.style.zoom=String(z);},zoom);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
    assert.equal(await preview.isVisible(),true);assert.equal(await submit.isVisible(),true);
   }
  }
  assert.notEqual(colors[0],colors[1]);assert.equal(colors[1],colors[2]);
  await page.evaluate(()=>{document.documentElement.style.zoom='1';});
  await deadline.fill('2027-10-31T00:30');
  assert.match(await preview.innerText(),/2027-10-31T02:00Z/);
  assert.doesNotMatch(await preview.innerText(),/Укажите дедлайн/);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});

test('owner close waits for POST and authoritative GET; hidden counts stay hidden until confirmation without navigation',async t=>{
 const h=await fixture(t),owner=await h.browser.newContext({locale:'en-US',viewport:{width:320,height:800},reducedMotion:'reduce'}),voter=await h.browser.newContext();
 try{
  const created=await owner.request.post(h.base+'/api/polls',{data:{title:'Close transition',options:['Zulu','Alpha'],hideResultsUntilClose:true}});
  assert.equal(created.status(),201,await created.text());const {id}=await created.json();
  assert.equal((await voter.request.post(h.base+'/api/poll/vote',{data:{id,choice:1}})).status(),200);
  const page=await owner.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(h.base+'/decide/?poll='+id);await page.locator('#close').waitFor();
  await page.evaluate(()=>{window.closeDocumentToken=123;});
  let posts=0,releasePost,releaseGet,postReached,getReached;
  const postGate=new Promise(r=>{releasePost=r;}),getGate=new Promise(r=>{releaseGet=r;});
  const postReady=new Promise(r=>{postReached=r;}),getReady=new Promise(r=>{getReached=r;});
  await page.route('**/api/poll/close',async route=>{
   posts++;const response=await route.fetch();postReached(response.status());await postGate;await route.fulfill({response});
  });
  await page.route('**/api/poll?id=*',async route=>{
   const response=await route.fetch();getReached(response.status());await getGate;await route.fulfill({response});
  });
  try{
   await page.locator('#close').focus();await page.keyboard.press('Enter');
   assert.equal(await postReady,200);
   for(const phase of ['post','get']){
    assert.equal(await page.locator('#poll-final-results,.result-line,.own,.leader').count(),0);
    assert.equal(await page.locator('#poll-results-hidden').isVisible(),true);
    assert.equal(await page.locator('#close:enabled,#refresh:enabled,.poll-option:enabled').count(),0);
    await page.keyboard.press('Enter');assert.equal(posts,1);
    if(phase==='post'){releasePost();assert.equal(await getReady,200);}
   }
  }finally{releasePost();releaseGet();}
  await page.locator('#poll-final-results').waitFor();
  await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
  assert.equal(await page.evaluate(()=>window.closeDocumentToken),123);
  assert.deepEqual(await page.locator('#poll-final-results progress').evaluateAll(nodes=>nodes.map(n=>n.value)),[0,1]);
  assert.equal(await page.locator('#close,.poll-option,#poll-results-hidden').count(),0);
  assert.equal(posts,1);
  await page.unroute('**/api/poll/close');await page.unroute('**/api/poll?id=*');
  const stored=await owner.request.get(h.base+'/api/poll?id='+id);assert.equal((await stored.json()).closed,true);
  await page.locator('[data-preference="language"][data-value="ru"]').click();
  await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('#poll-final-results'));
  assert.deepEqual(await page.locator('#poll-final-results progress').evaluateAll(nodes=>nodes.map(n=>n.value)),[0,1]);
  await page.reload();await page.locator('#poll-final-results').waitFor();
  assert.equal(await page.locator('#close,.poll-option').count(),0);
  assert.deepEqual(errors,[]);
 }finally{await voter.close();await owner.close();}
});
