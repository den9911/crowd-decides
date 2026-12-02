import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';

test('UTC creation preview and published deadline agree across Madrid autumn DST, language reload and theme changes',async t=>{
 const dataDir=await mkdtemp(join(tmpdir(),'deadline-preferences-'));
 let now=Date.parse('2027-10-30T12:00:00Z');
 const app=await createApp({dataDir,disableRateLimit:true,appId:'decide',pollNow:()=>now});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+app.server.address().port;
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await new Promise(resolve=>app.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
 const context=await browser.newContext({locale:'en-US',timezoneId:'Europe/Madrid',viewport:{width:320,height:800},colorScheme:'dark'});
 const title='Длинный пользовательский вопрос '+ 'Я'.repeat(100),options=['Я'.repeat(80),'B'.repeat(80)];
 try{
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.clock.setFixedTime(new Date(now));
  await page.goto(origin+'/decide/');
  await page.locator('#create-poll').waitFor();
  assert.equal(await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),'Europe/Madrid');
  await page.locator('input[name="title"]').fill(title);
  await page.locator('textarea[name="options"]').fill(options.join('\n'));
  const deadline=page.locator('#poll-deadline'),preview=page.locator('#poll-deadline-preview');
  await deadline.fill('2027-10-31T00:30');
  assert.match(await preview.innerText(),/2:30.*GMT\+2/);
  await deadline.fill('2027-10-31T01:30');
  assert.match(await preview.innerText(),/2:30.*GMT\+1/);
  await page.locator('input[name="mode"][value="meeting"]').check();
  const slots='2027-11-01T10:00\n2027-11-02T10:00';
  await page.locator('textarea[name="slots"]').fill(slots);
  await page.locator('input[name="mode"][value="multiple"]').check();
  await page.locator('[data-preference="language"][data-value="ru"]').click();
  await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('#create-poll'));
  assert.equal(await page.locator('input[name="title"]').inputValue(),title);
  assert.equal(await page.locator('textarea[name="options"]').inputValue(),options.join('\n'));
  assert.equal(await deadline.inputValue(),'2027-10-31T01:30');
  assert.deepEqual(await page.locator('input[name="mode"]').evaluateAll(items=>items.map(el=>[el.value,el.checked])),[['single',false],['multiple',true],['meeting',false]]);
  await page.locator('input[name="mode"][value="meeting"]').check();
  assert.equal(await page.locator('textarea[name="slots"]').inputValue(),slots);
  await page.locator('input[name="mode"][value="multiple"]').check();
  assert.equal(await page.locator('textarea[name="options"]').inputValue(),options.join('\n'));
  assert.match(await preview.innerText(),/2:30.*GMT\+1/);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('minute:preferences')).language),'ru');
  await page.locator('#create-poll button[type="submit"]').click();
  await page.waitForURL(url=>url.searchParams.has('poll'));
  const id=new URL(page.url()).searchParams.get('poll'),iso='2027-10-31T01:30:00.000Z';
  await page.locator('#poll-deadline-value').waitFor();
  assert.equal(await page.locator('#poll-deadline-value').getAttribute('datetime'),iso);
  assert.match(await page.locator('#poll-deadline-value').innerText(),/2:30.*GMT\+1/);
  assert.equal(await page.locator('#poll-deadline-utc').innerText(),'UTC 2027-10-31 01:30:00Z');
  assert.equal(await page.locator('.poll-title').innerText(),title);
  const before=await(await context.request.get(origin+'/api/poll?id='+id)).json();
  assert.equal(before.expiresAt,Date.parse(iso));assert.equal(before.mode,'multiple');assert.deepEqual(before.options,options);
  await page.reload();await page.locator('#poll-deadline-value').waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'),'ru');
  await page.locator('[data-preference="language"][data-value="en"]').click();
  await page.waitForFunction(()=>document.documentElement.lang==='en'&&document.querySelector('#poll-deadline-value'));
  assert.equal(await page.locator('.poll-title').innerText(),title);
  assert.equal(await page.locator('#poll-deadline-value').getAttribute('datetime'),iso);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('minute:preferences')).language),'en');
  const guest=await browser.newContext({locale:'ru-RU',timezoneId:'Europe/Madrid',viewport:{width:320,height:800},colorScheme:'dark'});
  try{
   await guest.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Denied','SecurityError');}}));
   const visitor=await guest.newPage();visitor.on('pageerror',error=>errors.push(error.message));
   await visitor.goto(origin+'/decide/?poll='+id);
   await visitor.locator('#poll-deadline-value').waitFor();
   const colors=[];
   for(const theme of ['light','dark','system']){
    await visitor.locator('[data-preference="theme"][data-value="'+theme+'"]').click();
    assert.equal(await visitor.locator('html').getAttribute('data-theme'),theme==='system'?'dark':theme);
    const styles=await visitor.evaluate(()=>{
     const lum=rgb=>{const values=rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(v=>{const x=Number(v)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return .2126*values[0]+.7152*values[1]+.0722*values[2];};
     const bg=lum(getComputedStyle(document.querySelector('#published-poll')).backgroundColor);
     const ratios=['#poll-deadline-value','#poll-deadline-zone','#poll-deadline-utc'].map(selector=>{const fg=lum(getComputedStyle(document.querySelector(selector)).color);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);});
     return {ratios,scrollbar:getComputedStyle(document.documentElement).scrollbarColor,width:getComputedStyle(document.documentElement).scrollbarWidth};
    });
    assert.ok(styles.ratios.every(ratio=>ratio>=4.5),JSON.stringify(styles));
    assert.equal(styles.width,'thin');assert.notEqual(styles.scrollbar,'auto');colors.push(styles.scrollbar);
    assert.equal(await visitor.locator('#poll-deadline-value').getAttribute('datetime'),iso);
   }
   assert.notEqual(colors[0],colors[1]);assert.equal(colors[1],colors[2]);
   await visitor.emulateMedia({colorScheme:'light'});await visitor.waitForFunction(()=>document.documentElement.dataset.theme==='light');
   now=Date.parse(iso);
   await visitor.locator('#refresh').focus();await visitor.keyboard.press('Enter');
   await visitor.locator('#poll-final-results').waitFor();
   assert.equal(await visitor.locator('#poll-deadline-value').getAttribute('datetime'),iso);
   assert.equal(await visitor.locator('.poll-option,#close,#copy-poll').count(),0);
   await visitor.locator('#share').click();await visitor.locator('#poll-copy-link').waitFor();
   assert.equal(await visitor.locator('#poll-share-url').inputValue(),visitor.url());
  }finally{await guest.close();}
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
