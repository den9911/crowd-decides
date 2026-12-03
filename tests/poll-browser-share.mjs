import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';

test('published link disclosure copies the exact URL, reports denial and cancellation, and preserves keyboard access',async t=>{
 const dataDir=await mkdtemp(join(tmpdir(),'poll-share-'));
 const app=await createApp({dataDir,disableRateLimit:true,appId:'decide'});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+app.server.address().port;
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await new Promise(resolve=>app.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
 for(const language of ['en','ru']){
  const context=await browser.newContext({locale:language==='en'?'en-US':'ru-RU',viewport:{width:320,height:800},permissions:['clipboard-read','clipboard-write']});
  try{
   const title='Пользовательский вопрос '+language;
   const response=await context.request.post(origin+'/api/polls',{data:{title,options:['A','B']}});
   assert.equal(response.status(),201);
   const id=(await response.json()).id;
   const url=origin+'/decide/?poll='+id+'&ref='+ 'a'.repeat(500);
   const page=await context.newPage(),errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.addInitScript(()=>{
    window.shareCalls=[];
    Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{
     window.shareCalls.push(data);
     if(window.shareMode==='cancel')throw new DOMException('Canceled','AbortError');
     if(window.shareMode==='fail')throw new DOMException('Denied','NotAllowedError');
    }});
   });
   await page.goto(url);
   await page.locator('#share').waitFor();
   assert.equal(await page.locator('html').getAttribute('lang'),language);
   assert.equal(await page.locator('#poll-share-panel').count(),0);
   await page.locator('#share').focus();await page.keyboard.press('Enter');
   await page.locator('#poll-copy-link').waitFor();
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'poll-copy-link');
   assert.equal(await page.locator('#share').getAttribute('aria-expanded'),'true');
   assert.equal(await page.locator('#poll-share-url').inputValue(),url);
   assert.equal(await page.locator('#poll-share-url').getAttribute('readonly'),'');
   const status=page.locator('#poll-share-status');
   assert.equal(await status.getAttribute('role'),'status');
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>/Link copied|Ссылка скопирована/.test(document.querySelector('#poll-share-status').textContent));
   assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),url);
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'poll-copy-link');
   for(const [width,zoom] of [[320,1],[400,1.25],[640,2]]){
    await page.setViewportSize({width,height:1200});
    await page.evaluate(zoom=>{document.documentElement.style.zoom=String(zoom);},zoom);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true,'share layout '+language+' '+zoom);
    for(const selector of ['#poll-share-url','#poll-copy-link','#poll-native-share','#poll-share-dismiss'])assert.equal(await page.locator(selector).isVisible(),true);
   }
   await page.evaluate(()=>{window.shareMode='cancel';});
   await page.locator('#poll-native-share').focus();await page.keyboard.press('Enter');
   await page.waitForFunction(()=>/Sharing canceled|Отправка отменена/.test(document.querySelector('#poll-share-status').textContent));
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'poll-native-share');
   assert.deepEqual(await page.evaluate(()=>window.shareCalls),[{url,title}]);
   await page.evaluate(()=>{window.shareMode='success';});
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>/Link handed|Ссылка передана/.test(document.querySelector('#poll-share-status').textContent));
   assert.equal(await page.evaluate(()=>window.shareCalls.length),2);
   await page.evaluate(()=>{window.shareMode='fail';});
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.activeElement?.id==='poll-share-url');
   assert.match(await status.innerText(),/Share menu unavailable|Меню отправки недоступно/);
   assert.equal(await page.evaluate(()=>window.shareCalls.length),3);
   await page.evaluate(()=>{
    window.copyCalls=0;
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:()=>{window.copyCalls++;return new Promise((resolve,reject)=>{window.rejectCopy=reject;});}}});
   });
   await page.locator('#poll-copy-link').focus();await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.querySelector('#poll-copy-link').getAttribute('aria-disabled')==='true');
   await page.keyboard.press('Enter');
   assert.equal(await page.evaluate(()=>window.copyCalls),1);
   await page.evaluate(()=>window.rejectCopy(new DOMException('Denied','NotAllowedError')));
   await page.waitForFunction(()=>document.activeElement?.id==='poll-share-url');
   assert.match(await status.innerText(),/Copying is unavailable|Копирование недоступно/);
   assert.deepEqual(await page.locator('#poll-share-url').evaluate(el=>[el.selectionStart,el.selectionEnd]),[0,url.length]);
   await page.keyboard.press('Escape');
   assert.equal(await page.locator('#poll-share-panel').count(),0);
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'share');
   assert.equal(await page.locator('#share').getAttribute('aria-expanded'),'false');
   await page.evaluate(()=>{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined});
    Object.defineProperty(navigator,'share',{configurable:true,value:undefined});
   });
   await page.keyboard.press('Enter');
   await page.locator('#poll-copy-link').waitFor();
   assert.equal(await page.locator('#poll-native-share').count(),0);
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.activeElement?.id==='poll-share-url');
   assert.match(await status.innerText(),/Copying is unavailable|Копирование недоступно/);
   await page.locator('#poll-share-dismiss').click();
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'share');
   const result=await(await context.request.get(origin+'/api/poll?id='+id)).json();
   assert.equal(result.isOwner,true);assert.equal(result.closed,false);assert.deepEqual(result.counts,[]);
   assert.deepEqual(errors,[]);
  }finally{await context.close();}
 }
});

test('closed guest can copy after EN/RU reload and use the disclosure in every theme with storage denied',async t=>{
 const dataDir=await mkdtemp(join(tmpdir(),'poll-share-preferences-'));
 const app=await createApp({dataDir,disableRateLimit:true,appId:'decide'});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+app.server.address().port;
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await new Promise(resolve=>app.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
 const owner=await browser.newContext();
 try{
  const title='Пользовательский вопрос '+ 'Я'.repeat(100),options=['Ваш голос '+ 'Я'.repeat(65),'Leading '+ 'B'.repeat(65)];
  const created=await owner.request.post(origin+'/api/polls',{data:{title,options}});
  assert.equal(created.status(),201);const id=(await created.json()).id;
  assert.equal((await owner.request.post(origin+'/api/poll/close',{data:{id}})).status(),200);
  const url=origin+'/decide/?poll='+id;
  const guest=await browser.newContext({locale:'en-US',viewport:{width:320,height:800},permissions:['clipboard-read','clipboard-write']});
  try{
   const page=await guest.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(url);await page.locator('#poll-final-results').waitFor();
   await page.locator('#share').focus();await page.keyboard.press('Enter');
   await page.locator('#poll-copy-link').waitFor();
   assert.equal(await page.locator('#poll-share-heading').innerText(),'Share a link');
   await page.locator('[data-preference="language"][data-value="ru"]').click();
   await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('#poll-final-results'));
   assert.equal(await page.locator('#poll-share-panel').count(),0);
   await page.reload();await page.locator('#poll-final-results').waitFor();
   assert.equal(await page.locator('html').getAttribute('lang'),'ru');
   assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('minute:preferences')).language),'ru');
   assert.equal(await page.locator('.poll-title').innerText(),title);
   assert.deepEqual(await page.locator('.result-line .row span').evaluateAll(items=>items.map(el=>el.firstChild.textContent)),options);
   await page.locator('#share').focus();await page.keyboard.press('Enter');
   await page.locator('#poll-copy-link').waitFor();
   assert.equal(await page.locator('#poll-share-heading').innerText(),'Поделиться ссылкой');
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>/Ссылка скопирована/.test(document.querySelector('#poll-share-status').textContent));
   assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),url);
   await page.keyboard.press('Escape');
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'share');
   assert.equal(await page.locator('#copy-poll,#close,.poll-option').count(),0);
   assert.deepEqual(errors,[]);
  }finally{await guest.close();}
  const denied=await browser.newContext({locale:'ru-RU',viewport:{width:320,height:800},colorScheme:'dark',permissions:['clipboard-read','clipboard-write']});
  try{
   assert.equal((await denied.cookies()).length,0);
   await denied.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Denied','SecurityError');}}));
   const page=await denied.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(url);await page.locator('#poll-final-results').waitFor();
   await page.locator('#share').focus();await page.keyboard.press('Enter');await page.locator('#poll-copy-link').waitFor();
   const colors=[];
   for(const theme of ['light','dark','system']){
    await page.locator('[data-preference="theme"][data-value="'+theme+'"]').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'),theme==='system'?'dark':theme);
    assert.equal(await page.locator('#poll-share-url').inputValue(),url);
    const styles=await page.evaluate(()=>{
     const lum=rgb=>{const values=rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(v=>{const x=Number(v)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return .2126*values[0]+.7152*values[1]+.0722*values[2];};
     const panel=getComputedStyle(document.querySelector('#poll-share-panel')),input=getComputedStyle(document.querySelector('#poll-share-url'));
     const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
     return {panel:contrast(panel.color,panel.backgroundColor),input:contrast(input.color,input.backgroundColor),width:getComputedStyle(document.documentElement).scrollbarWidth,color:getComputedStyle(document.documentElement).scrollbarColor};
    });
    assert.ok(styles.panel>=4.5&&styles.input>=4.5,JSON.stringify(styles));
    assert.equal(styles.width,'thin');assert.notEqual(styles.color,'auto');colors.push(styles.color);
   }
   assert.notEqual(colors[0],colors[1]);assert.equal(colors[1],colors[2]);
   await page.emulateMedia({colorScheme:'light'});await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
   await page.locator('#poll-copy-link').focus();await page.keyboard.press('Enter');
   await page.waitForFunction(()=>/Ссылка скопирована/.test(document.querySelector('#poll-share-status').textContent));
   assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),url);
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'poll-copy-link');
   assert.notEqual(await page.locator('#poll-copy-link').evaluate(el=>getComputedStyle(el).outlineStyle),'none');
   await page.setViewportSize({width:640,height:1200});await page.evaluate(()=>{document.documentElement.style.zoom='2';});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
   await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement?.id),'share');
   const poll=await(await denied.request.get(origin+'/api/poll?id='+id)).json();
   assert.equal(poll.isOwner,false);assert.equal(poll.closed,true);assert.deepEqual(poll.options,options);assert.deepEqual(poll.counts,[]);
   assert.deepEqual(errors,[]);
  }finally{await denied.close();}
 }finally{await owner.close();}
});
