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
