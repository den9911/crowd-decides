import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';

// Compare normal and lost-ACK ballots for each typed poll, not unlike workloads.
test('typed ballots reconcile with static, accessible results even without motion APIs',async t=>{
 const dataDir=await mkdtemp(join(tmpdir(),'poll-typed-motion-'));
 const app=await createApp({dataDir,disableRateLimit:true,appId:'decide'});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.server.address().port;
 const browser=await chromium.launch();
 const owner=await browser.newContext();
 try{
  const deadline=Math.ceil((Date.now()+86400000)/60000)*60000;
  const options=['Zulu '+'A'.repeat(65),'Alpha '+'Я'.repeat(65),'Middle'];
  const slots=[deadline+86400000,deadline+172800000,deadline+259200000];
  const samples={};
  for(const mode of ['multiple','meeting']){
   const ru=mode==='meeting';
   const viewer=await browser.newContext({locale:ru?'ru-RU':'en-US',viewport:{width:320,height:800},reducedMotion:'reduce',colorScheme:'dark'});
   try{
    await viewer.addInitScript(()=>{
     Object.defineProperty(Element.prototype,'animate',{value:undefined,configurable:true});
     Object.defineProperty(document,'startViewTransition',{value:undefined,configurable:true});
    });
    const page=await viewer.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    const cdp=await viewer.newCDPSession(page);await cdp.send('Performance.enable');
    const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
    samples[mode]={};
    for(const outcome of ['confirmed','lostAck']){
     const created=await owner.request.post(base+'/api/polls',{data:{title:'Typed '+mode+' '+outcome,mode,hideResultsUntilClose:true,expiresAt:deadline,...(ru?{slots}:{options})}});
     assert.equal(created.status(),201,await created.text());const {id}=await created.json();
     await page.goto(base+'/decide/?poll='+id);
     const submit=page.locator(ru?'.poll-option:nth-child(2)':'#multi-vote button[type=submit]');
     await submit.waitFor();
     if(!ru){const inputs=page.locator('#multi-vote input');await inputs.nth(0).focus();await page.keyboard.press('Space');await inputs.nth(2).focus();await page.keyboard.press('Space');}
     let posts=0;
     await page.route('**/api/poll/vote',async route=>{
      posts++;const response=await route.fetch();
      if(outcome==='lostAck')await route.abort('failed');else await route.fulfill({response});
     });
     await submit.focus();const before=await metrics();await page.keyboard.press('Enter');
     await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title')&&document.querySelectorAll('#poll-results-hidden p').length===2);
     const after=await metrics();
     samples[mode][outcome]=Object.fromEntries(['TaskDuration','ScriptDuration','LayoutCount','RecalcStyleCount'].map(key=>{
      assert.ok(Number.isFinite(before[key])&&Number.isFinite(after[key])&&after[key]>=before[key],key);return [key,after[key]-before[key]];
     }));
     assert.equal(posts,1);assert.equal(await page.locator('.result-line,.own,.leader').count(),0);
     assert.equal(await page.locator('#multi-vote,.poll-option').count(),0);
     const hidden=await viewer.request.get(base+'/api/poll?id='+id);const state=await hidden.json();
     assert.equal(hidden.status(),200);assert.equal(state.counts,null);assert.deepEqual(state.choice,ru?'1':[0,2]);
     await page.unroute('**/api/poll/vote');
     assert.equal((await owner.request.post(base+'/api/poll/close',{data:{id}})).status(),200);
     await page.locator('#refresh').focus();await page.keyboard.press('Enter');
     await page.waitForFunction(()=>document.activeElement?.classList.contains('poll-title')&&document.querySelector('#poll-final-results'));
     const expected=ru?[0,1,0]:[1,0,1];
     for(const theme of ['light','dark','system']){
      await page.locator('[data-preference="theme"][data-value="'+theme+'"]').click();
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme==='system'?'dark':theme);
      assert.deepEqual(await page.locator('.result-line progress').evaluateAll(nodes=>nodes.map(n=>n.value)),expected);
      const rows=await page.locator('.result-line').evaluateAll(nodes=>nodes.map(n=>({label:n.querySelector('.row span').firstChild.textContent,own:n.querySelector('.own')?.textContent??null,leader:n.querySelector('.leader')?.textContent??null})));
      assert.deepEqual(rows.map(row=>row.own),expected.map(n=>n?(ru?'Ваш голос':'Your vote'):null));
      assert.deepEqual(rows.map(row=>row.leader),expected.map(n=>n?(ru?'Лидер':'Leading'):null));
      if(ru)for(let i=0;i<rows.length;i++)assert.ok(rows[i].label.includes(new Date(slots[i]).toISOString().slice(0,16)+'Z'));
      else assert.deepEqual(rows.map(row=>row.label),options);
      const styles=await page.evaluate(()=>{
       const lum=rgb=>{const values=rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(v=>{const x=Number(v)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return .2126*values[0]+.7152*values[1]+.0722*values[2];};
       const bg=lum(getComputedStyle(document.querySelector('#published-poll')).backgroundColor);
       const ratios=[...document.querySelectorAll('.result-line strong,.result-line small')].map(n=>{const fg=lum(getComputedStyle(n).color);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);});
       const bars=[...document.querySelectorAll('.result-line progress')].map(n=>{const s=getComputedStyle(n);return [s.animationName,s.transitionDuration];});
       const root=getComputedStyle(document.documentElement);return {ratios,bars,width:root.scrollbarWidth,color:root.scrollbarColor};
      });
      assert.ok(styles.ratios.every(r=>r>=4.5),JSON.stringify(styles));assert.deepEqual(styles.bars,expected.map(()=>['none','0s']));
      assert.equal(styles.width,'thin');assert.notEqual(styles.color,'auto');
      for(const [width,zoom] of [[320,1],[640,2]]){
       await page.setViewportSize({width,height:1200});await page.evaluate(z=>{document.documentElement.style.zoom=String(z);},zoom);
       assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
       assert.equal(await page.locator('#refresh').isVisible(),true);
      }
      await page.evaluate(()=>{document.documentElement.style.zoom='1';});await page.setViewportSize({width:320,height:800});
     }
     assert.deepEqual(errors,[]);
    }
    await cdp.detach();
   }finally{await viewer.close();}
  }
  t.diagnostic(JSON.stringify({scenario:'keyboard typed ballot, hidden totals; matched confirmed and lost-ACK paths per mode',units:{TaskDuration:'s',ScriptDuration:'s',LayoutCount:'count',RecalcStyleCount:'count'},samples}));
 }finally{await owner.close();await browser.close();}
});
