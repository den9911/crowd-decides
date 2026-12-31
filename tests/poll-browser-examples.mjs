import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';

test('localized editorial examples expand by keyboard, remain read-only and preserve draft and pending payload',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'poll-examples-'));
  const app=await createApp({dataDir,disableRateLimit:true,appId:'decide'});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${app.server.address().port}`,browser=await chromium.launch();
  t.after(async()=>{await browser.close();await new Promise(resolve=>app.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
  const context=await browser.newContext({locale:'en-US',viewport:{width:320,height:800},colorScheme:'dark'});
  try{
    const page=await context.newPage(),errors=[],payloads=[],loads=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{
      const path=new URL(request.url()).pathname;
      if(request.method()==='POST'&&path==='/api/polls')payloads.push(request.postDataJSON());
      if(path.endsWith('/decide/examples.js'))loads.push(path);
    });
    await page.goto(base+'/decide/');await page.locator('#create-poll').waitFor();
    const examples=page.locator('#poll-examples'),summary=examples.locator('summary'),items=examples.locator('[data-example-id]');
    const title=page.locator('input[name=title]'),options=page.locator('textarea[name=options]');
    assert.equal(await examples.evaluate(el=>el.open),false);assert.equal(loads.length,0);
    await title.fill('Пользовательский вопрос / Custom question');await options.fill('A'.repeat(80)+'\n'+'B'.repeat(80));
    await page.locator('#save-poll-draft').click();
    const saved=await page.evaluate(()=>localStorage.getItem('minute:poll-draft'));
    const open=async()=>{await summary.focus();await page.keyboard.press('Enter');await items.first().waitFor();assert.equal(await examples.evaluate(el=>el.open),true);assert.equal(await summary.evaluate(el=>document.activeElement===el),true);};
    await open();assert.equal(loads.length,1);assert.equal(await items.count(),3);
    assert.equal(await items.first().locator('h3').innerText(),'What shall we do on Saturday?');
    assert.match(await examples.innerText(),/not published polls/);
    const identities=await items.evaluateAll(els=>els.map(el=>[el.dataset.exampleId,el.dataset.exampleVersion]));
    for(const theme of ['system','light','dark']){
      await page.locator(`[data-preference=theme][data-value=${theme}]`).click();
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme==='light'?'light':'dark');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
    }
    assert.equal(await summary.evaluate(el=>el.tagName),'SUMMARY');
    assert.equal(await examples.locator('button,input,textarea,img').count(),0);
    await summary.focus();await page.keyboard.press('Space');assert.equal(await examples.evaluate(el=>el.open),false);
    await open();assert.equal(loads.length,1,'reopening must not request the module again');
    assert.equal(payloads.length,0);assert.equal(app.db.prepare('SELECT COUNT(*) n FROM polls').get().n,0);
    await page.locator('[data-preference=language][data-value=ru]').click();
    await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('#create-poll'));
    // Settings restore forms only after mount; wait for the user content to be restored.
    await page.waitForFunction(()=>document.querySelector('input[name=title]')?.value==='Пользовательский вопрос / Custom question');
    assert.equal(await examples.evaluate(el=>el.open),false);await open();
    assert.equal(await items.first().locator('h3').innerText(),'Чем займёмся в субботу?');
    assert.deepEqual(await items.evaluateAll(els=>els.map(el=>[el.dataset.exampleId,el.dataset.exampleVersion])),identities);
    assert.equal(await options.inputValue(),'A'.repeat(80)+'\n'+'B'.repeat(80));
    assert.equal(await page.evaluate(()=>localStorage.getItem('minute:poll-draft')),saved);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('minute:pending-poll')),null);
    for(const theme of ['system','light','dark']){
      await page.locator(`[data-preference=theme][data-value=${theme}]`).click();
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme==='light'?'light':'dark');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
    }
    assert.equal(payloads.length,0);
    // A real browser-intercepted timeout before delivery: the exact pending request must survive both help expansion and reload.
    // Existing form-preview and multiple-recovery regressions separately exercise a committed request with a lost ACK.
    const invalid=await page.locator('#create-poll').evaluate(form=>Array.from(form.elements).filter(el=>el.willValidate&&!el.validity.valid).map(el=>({name:el.name,message:el.validationMessage})));
    assert.deepEqual(invalid,[],'user draft must remain a valid submission');
    await page.route('**/api/polls',route=>route.abort('timedout'));
    const submit=page.locator('#create-poll button[type=submit]');
    // Use the focused submit control rather than a pointer hit at the end of the expanded form.
    await submit.focus();await submit.press('Enter');
    try{await page.waitForFunction(()=>sessionStorage.getItem('minute:pending-poll')!==null,{},{timeout:5000});}
    catch(error){assert.fail('Submission did not persist its request: '+JSON.stringify(await page.evaluate(()=>({notice:document.querySelector('#status')?.textContent,invalid:[...document.querySelector('#create-poll').elements].filter(el=>el.willValidate&&!el.validity.valid).map(el=>el.name),mode:document.querySelector('input[name=mode]:checked')?.value,active:document.activeElement?.tagName,optionLengths:document.querySelector('textarea[name=options]')?.value.split('\n').map(option=>option.length)}))));}
    await page.locator('#poll-feedback').waitFor();
    assert.equal(app.db.prepare('SELECT COUNT(*) n FROM polls').get().n,0);
    const pending=await page.evaluate(()=>sessionStorage.getItem('minute:pending-poll'));
    assert.ok(pending);assert.equal(payloads.length,1);
    await page.reload();await title.waitFor();await open();
    assert.equal(await title.evaluate(el=>el.readOnly),true);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('minute:pending-poll')),pending);
    assert.equal(await page.evaluate(()=>localStorage.getItem('minute:poll-draft')),saved);
    assert.equal(payloads.length,1);
    await page.unroute('**/api/polls');
    await page.locator('#create-poll button[type=submit]').click();
    await page.waitForURL(url=>url.searchParams.has('poll'));
    await page.locator('.poll-title').waitFor();
    assert.equal(await page.locator('.poll-title').innerText(),'Пользовательский вопрос / Custom question');
    assert.equal(await examples.count(),0);assert.deepEqual(payloads[1],payloads[0]);
    assert.equal(app.db.prepare('SELECT COUNT(*) n FROM polls').get().n,1);
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
});
