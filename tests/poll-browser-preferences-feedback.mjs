import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createApp} from '../server/index.mjs';

test('segmented controls give immediate feedback, retain geometry and respect reduced motion',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'preferences-feedback-'));
  const app=await createApp({dataDir,disableRateLimit:true,appId:'decide'});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const html=await readFile(new URL('../index.html',import.meta.url));
  const preview=createServer((req,res)=>{if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end(html);}else{res.writeHead(404);res.end();}});
  await new Promise(resolve=>preview.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await Promise.all([new Promise(resolve=>app.server.close(resolve)),new Promise(resolve=>preview.close(resolve))]);await rm(dataDir,{recursive:true,force:true});});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  for(const [origin,language,theme] of [
    ['http://127.0.0.1:'+app.server.address().port+'/decide/','[data-preference="language"]','[data-preference="theme"]'],
    ['http://127.0.0.1:'+preview.address().port+'/','[data-lang]','[data-theme]']
  ]){
    const context=await browser.newContext({locale:'en-US',viewport:{width:320,height:800}});
    try{
      const page=await context.newPage();await page.goto(origin);
      const en=page.locator(language).first(),ru=page.locator(language).nth(1),dark=page.locator(theme).last();
      await en.waitFor();await en.waitFor({state:'visible'});
      const bounds=await dark.boundingBox();
      await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
      await page.mouse.down();
      await page.waitForFunction(selector=>getComputedStyle([...document.querySelectorAll(selector)].at(-1).querySelector('span')).transform!=='none',theme);
      assert.deepEqual(await dark.boundingBox(),bounds);
      await page.mouse.up();
      assert.equal(await dark.getAttribute('aria-pressed'),'true');
      assert.equal(await page.locator(theme+'[aria-pressed="true"]').count(),1);
      await page.emulateMedia({reducedMotion:'reduce'});
      await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);await page.mouse.down();
      assert.equal(await dark.locator('span').evaluate(el=>getComputedStyle(el).transform),'none');await page.mouse.up();
      const state=await page.evaluate(selector=>{
        const [first,second]=document.querySelectorAll(selector);
        second.click();const after=[first.getAttribute('aria-pressed'),second.getAttribute('aria-pressed')];
        first.click();return {after,final:[first.getAttribute('aria-pressed'),second.getAttribute('aria-pressed')]};
      },language);
      assert.deepEqual(state.after,['false','true']);assert.deepEqual(state.final,['true','false']);
      await en.focus();await page.keyboard.press('Enter');assert.equal(await en.getAttribute('aria-pressed'),'true');
    }finally{await context.close();}
  }
});
