import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';

test('close announces pending state, recovers focus after a detached share panel and reconciles a lost ACK without animation',async t=>{
 const dataDir=await mkdtemp(join(tmpdir(),'poll-close-a11y-'));
 const app=await createApp({dataDir,disableRateLimit:true,appId:'decide'});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+app.server.address().port;
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await new Promise(resolve=>app.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
 const names=['TaskDuration','ScriptDuration','LayoutCount','RecalcStyleCount'];
 const samples={};
 for(const scenario of ['confirmed','lostAck']){
  const ru=scenario==='lostAck';
  const owner=await browser.newContext({locale:ru?'ru-RU':'en-US',viewport:{width:320,height:800},reducedMotion:'reduce',colorScheme:'dark'});
  const voter=await browser.newContext();
  try{
   await owner.addInitScript(()=>{
    Object.defineProperty(Element.prototype,'animate',{value:undefined,configurable:true});
    Object.defineProperty(document,'startViewTransition',{value:undefined,configurable:true});
   });
   const options=['Zulu '+'A'.repeat(65),'Альфа '+'Я'.repeat(65)];
   const created=await owner.request.post(base+'/api/polls',{data:{title:'Close and reconcile',options,hideResultsUntilClose:true}});
   assert.equal(created.status(),201,await created.text());
   const {id}=await created.json();
   assert.equal((await voter.request.post(base+'/api/poll/vote',{data:{id,choice:1}})).status(),200);
   const page=await owner.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(base+'/decide/?poll='+id);
   await page.locator('#close').waitFor();
   assert.equal(await page.locator('html').getAttribute('lang'),ru?'ru':'en');
   await page.evaluate(()=>{window.closeDocumentToken=456;});
   const cdp=await owner.newCDPSession(page);await cdp.send('Performance.enable');
   const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
   let posts=0,gets=0,releasePost,postReached;
   const gate=new Promise(resolve=>{releasePost=resolve;});
   const ready=new Promise(resolve=>{postReached=resolve;});
   await page.route('**/api/poll/close',async route=>{
    posts++;const response=await route.fetch();postReached(response.status());await gate;
    if(ru)await route.abort('failed');else await route.fulfill({response});
   });
   await page.route('**/api/poll?id=*',async route=>{
    gets++;if(ru&&gets===1){await route.abort('failed');return;}
    await route.continue();
   });
   const before=await metrics();
   try{
    await page.locator('#close').focus();await page.keyboard.press('Enter');
    assert.equal(await ready,200);
    const pending=page.locator('#poll-feedback');
    assert.equal(await pending.getAttribute('role'),'status');
    assert.equal(await pending.innerText(),ru?'Завершение опроса…':'Closing poll…');
    assert.equal(await page.locator('#poll-final-results,.result-line,.own,.leader').count(),0);
    assert.equal(await page.locator('#close:enabled,#refresh:enabled,.poll-option:enabled').count(),0);
    await page.keyboard.press('Enter');assert.equal(posts,1);
    if(!ru){
     await page.locator('#share').focus();await page.keyboard.press('Enter');
     await page.locator('#poll-share-panel').waitFor();
     assert.equal(await page.evaluate(()=>document.activeElement?.id),'poll-copy-link');
    }
   }finally{releasePost();}
   if(ru){
    await page.waitForFunction(()=>document.querySelector('#poll-feedback')?.textContent.includes('Результат завершения не подтверждён'));
    assert.equal(await page.locator('#poll-final-results,.result-line,.own,.leader,#close').count(),0);
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'refresh');
    assert.equal(await page.locator('#refresh').isEnabled(),true);
    await page.keyboard.press('Enter');
   }
   await page.locator('#poll-final-results').waitFor();
   await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
   const after=await metrics();samples[scenario]={};
   for(const name of names){
    assert.ok(Number.isFinite(before[name])&&Number.isFinite(after[name]),name);
    samples[scenario][name]=after[name]-before[name];assert.ok(samples[scenario][name]>=0,name);
   }
   await cdp.detach();
   assert.equal(posts,1);assert.equal(gets,ru?2:1);
   assert.equal(await page.evaluate(()=>window.closeDocumentToken),456);
   assert.equal(await page.locator('#poll-share-panel,#poll-feedback,#poll-results-hidden,#close,.poll-option').count(),0);
   assert.deepEqual(await page.locator('.result-line .row span').evaluateAll(nodes=>nodes.map(n=>n.firstChild.textContent)),options);
   assert.deepEqual(await page.locator('.result-line progress').evaluateAll(nodes=>nodes.map(n=>n.value)),[0,1]);
   assert.equal(await page.locator('.result-line small.leader').innerText(),ru?'Лидер':'Leading');
   const colors=[];
   for(const theme of ['light','dark','system']){
    await page.locator('[data-preference="theme"][data-value="'+theme+'"]').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'),theme==='system'?'dark':theme);
    const styles=await page.evaluate(()=>{
     const lum=rgb=>{const values=rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(v=>{const x=Number(v)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return .2126*values[0]+.7152*values[1]+.0722*values[2];};
     const panel=getComputedStyle(document.querySelector('#published-poll')),root=getComputedStyle(document.documentElement);
     const text=[...document.querySelectorAll('#poll-final-heading,.result-line strong,.result-line small')].map(el=>{
      const s=getComputedStyle(el),a=lum(s.color),b=lum(panel.backgroundColor);
      return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
     });
     const bars=[...document.querySelectorAll('.result-line progress')].map(el=>{const s=getComputedStyle(el);return [s.animationName,s.transitionDuration];});
     return {text,bars,width:root.scrollbarWidth,color:root.scrollbarColor};
    });
    assert.ok(styles.text.every(r=>r>=4.5),JSON.stringify(styles));
    assert.deepEqual(styles.bars,[['none','0s'],['none','0s']]);
    assert.equal(styles.width,'thin');assert.notEqual(styles.color,'auto');colors.push(styles.color);
    for(const [width,zoom] of [[320,1],[640,2]]){
     await page.setViewportSize({width,height:1200});
     await page.evaluate(z=>{document.documentElement.style.zoom=String(z);},zoom);
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
     assert.equal(await page.locator('#poll-final-results').isVisible(),true);
     assert.equal(await page.locator('#refresh').isVisible(),true);
    }
   }
   assert.notEqual(colors[0],colors[1]);assert.equal(colors[1],colors[2]);
   const stored=await owner.request.get(base+'/api/poll?id='+id);
   const body=await stored.json();assert.equal(body.closed,true);assert.equal(body.isOwner,true);
   assert.deepEqual(errors,[]);
  }finally{await voter.close();await owner.close();}
 }
 t.diagnostic(JSON.stringify({scenario:'keyboard close and lost ACK with one failed GET; two rows; same Chromium executable; includes share interaction in confirmed path and retry in lost path',units:{TaskDuration:'s',ScriptDuration:'s',LayoutCount:'count',RecalcStyleCount:'count'},samples}));
});
