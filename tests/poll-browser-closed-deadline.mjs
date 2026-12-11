import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';

async function fixture(t,initial=Date.now()){
 const dataDir=await mkdtemp(join(tmpdir(),'closed-deadline-'));
 let now=initial;
 const app=await createApp({dataDir,disableRateLimit:true,appId:'decide',pollNow:()=>now});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+app.server.address().port;
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await new Promise(resolve=>app.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
 return {browser,base,get now(){return now;},set now(value){now=value;}};
}
async function create(context,base,data){
 const response=await context.request.post(base+'/api/polls',{data});
 assert.equal(response.status(),201,await response.text());
 return (await response.json()).id;
}
async function view(context,base,id){
 const response=await context.request.get(base+'/api/poll?id='+id);
 assert.equal(response.status(),200);return response.json();
}
async function layout(page){
 for(const [width,zoom] of [[320,1],[400,1.25],[640,2]]){
  await page.setViewportSize({width,height:1200});
  await page.evaluate(zoom=>{document.documentElement.style.zoom=String(zoom);},zoom);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true,'layout '+width+' / '+zoom);
  assert.equal(await page.locator('#refresh').isVisible(),true);
 }
 await page.evaluate(()=>{document.documentElement.style.zoom='1';});
 await page.setViewportSize({width:320,height:800});
}

test('empty closed single, multiple and meeting polls keep accurate results, copy policy and usable themes without storage',async t=>{
 const h=await fixture(t),deadline=Math.ceil((h.now+86400000)/60000)*60000;
 const options=['Опрос завершён. '+ 'Я'.repeat(60),'A'.repeat(80)];
 for(const [mode,language] of [['single','ru'],['multiple','en'],['meeting','ru']]){
  const owner=await h.browser.newContext({locale:language==='ru'?'ru-RU':'en-US',viewport:{width:320,height:800},colorScheme:'dark'});
  try{
   const title='Пользовательский вопрос '+mode+' '+ 'Я'.repeat(100);
   const data={title,mode,expiresAt:deadline,hideResultsUntilClose:true,...(mode==='meeting'?{slots:[deadline+86400000,deadline+172800000]}:{options})};
   const id=await create(owner,h.base,data),page=await owner.newPage(),errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(h.base+'/decide/?poll='+id);
   await page.locator('#close').waitFor();
   assert.equal(await page.locator('#poll-empty-results').count(),0);
   assert.equal(await page.locator('#poll-results-hidden').isVisible(),true);
   let posts=0;
   if(mode==='multiple'){
    await page.route('**/api/poll?id=*',route=>route.abort('failed'));
    await page.route('**/api/poll/close',async route=>{posts++;const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');});
   }
   await page.locator('#close').focus();await page.keyboard.press('Enter');
   if(mode==='multiple'){
    await page.waitForFunction(()=>document.activeElement?.id==='refresh' && !document.querySelector('#refresh')?.disabled);
    assert.equal(await page.locator('#refresh').isEnabled(),true);
    assert.equal(await page.locator('#poll-feedback').isVisible(),true);
    assert.equal(await page.locator('#multi-vote input:enabled,#multi-vote button:enabled,#close').count(),0);
    await page.unroute('**/api/poll?id=*');
    await page.keyboard.press('Enter');
    await page.locator('#poll-empty-results').waitFor();
    assert.equal(posts,1);
    await page.unroute('**/api/poll/close');
   }
   await page.locator('#poll-empty-results').waitFor();
   assert.equal(await page.evaluate(()=>document.activeElement?.classList.contains('poll-title')),true);
   assert.equal(await page.locator('#poll-final-results progress').count(),2);
   assert.equal(await page.locator('.result-line small.own,.result-line small.leader').count(),0);
   assert.deepEqual(await page.locator('#poll-final-results progress').evaluateAll(items=>items.map(x=>[x.value,x.max])),[[0,1],[0,1]]);
   assert.equal(await page.locator('#share').evaluate(el=>el.classList.contains('secondary')),true);
   assert.equal(await page.locator('.poll-option,#multi-vote,#close,#poll-results-hidden').count(),0);
   assert.equal(await page.locator('#copy-poll').count(),mode==='meeting'?0:1);
   assert.equal((await view(owner,h.base,id)).closed,true);
   await layout(page);
   const guest=await h.browser.newContext({locale:language==='ru'?'ru-RU':'en-US',viewport:{width:320,height:800},colorScheme:'dark'});
   try{
    assert.equal((await guest.cookies()).length,0);
    await guest.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new DOMException('denied','SecurityError');}}));
    const visitor=await guest.newPage();visitor.on('pageerror',error=>errors.push(error.message));
    await visitor.goto(h.base+'/decide/?poll='+id);
    await visitor.locator('#poll-empty-results').waitFor();
    assert.equal(await visitor.locator('.poll-option,#multi-vote,#close,#copy-poll,#create-poll').count(),0);
    assert.equal((await view(guest,h.base,id)).isOwner,false);
    assert.equal(await visitor.locator('html').getAttribute('lang'),language);
    const colors=[];
    for(const theme of ['light','dark','system']){
     await visitor.locator('[data-preference="theme"][data-value="'+theme+'"]').click();
     assert.equal(await visitor.locator('html').getAttribute('data-theme'),theme==='system'?'dark':theme);
     assert.equal(await visitor.locator('[data-preference="theme"][data-value="'+theme+'"]').getAttribute('aria-pressed'),'true');
     const scroll=await visitor.evaluate(()=>({width:getComputedStyle(document.documentElement).scrollbarWidth,color:getComputedStyle(document.documentElement).scrollbarColor}));
     assert.equal(scroll.width,'thin');assert.notEqual(scroll.color,'auto');colors.push(scroll.color);
     assert.equal(await visitor.locator('#new-poll').isVisible(),true);
    }
    assert.notEqual(colors[0],colors[1]);assert.equal(colors[1],colors[2]);
    await visitor.emulateMedia({colorScheme:'light'});
    await visitor.waitForFunction(()=>document.documentElement.dataset.theme==='light');
    await visitor.locator('#refresh').focus();await visitor.keyboard.press('Enter');
    await visitor.waitForFunction(()=>document.activeElement?.classList.contains('poll-title'));
    assert.equal(await visitor.locator('#poll-empty-results').isVisible(),true);
   }finally{await guest.close();}
   if(mode!=='meeting'){
    await page.locator('#copy-poll').focus();await page.keyboard.press('Enter');
    await page.locator('#create-poll').waitFor();
    assert.equal(await page.locator('input[name="title"]').inputValue(),title);
    assert.equal(await page.locator('textarea[name="options"]').inputValue(),options.join('\n'));
    assert.equal(await page.locator('#poll-deadline').inputValue(),'');
    assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('name')),'title');
    await page.locator('#create-poll button[type="submit"]').click();
    await page.waitForURL(url=>url.searchParams.has('poll'));
    const childId=new URL(page.url()).searchParams.get('poll');assert.notEqual(childId,id);
    const child=await view(owner,h.base,childId);
    assert.equal(child.expiresAt,null);assert.equal(child.closed,false);assert.deepEqual(child.options,options);assert.deepEqual(child.counts,[]);
    assert.deepEqual((await view(owner,h.base,id)).counts,[]);
   }
   assert.deepEqual(errors,[]);
  }finally{await owner.close();}
 }
});

test('deadline shows the same UTC instant in Madrid and Seoul across DST, expiry, retry and invalid data',async t=>{
 const initial=Date.parse('2027-03-27T12:00:00Z'),h=await fixture(t,initial);
 const instants=[Date.parse('2027-03-28T00:59:00Z'),Date.parse('2027-03-28T01:01:00Z')];
 const owner=await h.browser.newContext();
 try{
  const ids=[];
  for(const expiresAt of instants)ids.push(await create(owner,h.base,{title:'Дедлайн без перевода',options:['Я'.repeat(80),'B'.repeat(80)],expiresAt,hideResultsUntilClose:true}));
  const noDeadline=await create(owner,h.base,{title:'No deadline',options:['A','B']});
  for(const [language,timeZoneId,offsets] of [['en','Europe/Madrid',['GMT+1','GMT+2']],['ru','Asia/Seoul',['GMT+9','GMT+9']]]){
   const visitor=await h.browser.newContext({locale:language==='ru'?'ru-RU':'en-US',timezoneId:timeZoneId,viewport:{width:320,height:800}});
   try{
    const page=await visitor.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(h.base+'/decide/?poll='+noDeadline);
    await page.locator('#published-deadline').waitFor();
    assert.match(await page.locator('#published-deadline').innerText(),/No deadline is set|Дедлайн не установлен/);
    assert.equal(await page.locator('#poll-deadline-value').count(),0);
    for(let i=0;i<ids.length;i++){
     const id=ids[i],expiresAt=instants[i],iso=new Date(expiresAt).toISOString();
     h.now=expiresAt-1;
     await page.goto(h.base+'/decide/?poll='+id);
     await page.locator('#poll-deadline-value').waitFor();
     assert.equal(await page.locator('html').getAttribute('lang'),language);
     assert.equal(await page.locator('.poll-title').innerText(),'Дедлайн без перевода');
     assert.equal(await page.locator('#poll-deadline-value').getAttribute('datetime'),iso);
     assert.equal(await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),timeZoneId);
     const displayed=await page.locator('#poll-deadline-value').innerText();
     assert.ok(displayed.includes(offsets[i]),timeZoneId+' '+iso+' expected '+offsets[i]+' in '+displayed);
     assert.ok((await page.locator('#poll-deadline-zone').innerText()).includes(timeZoneId));
     assert.equal(await page.locator('#poll-deadline-utc').innerText(),'UTC '+iso.replace('T',' ').replace('.000Z','Z'));
     assert.equal(await page.locator('#poll-deadline-value').getAttribute('aria-describedby'),'poll-deadline-zone poll-deadline-utc');
     assert.equal(await page.locator('.poll-option').count(),2);
     await layout(page);
     h.now=expiresAt;
     await page.route('**/api/poll?id=*',route=>route.abort('failed'));
     await page.locator('#refresh').focus();await page.keyboard.press('Enter');
     await page.locator('#retry-poll').waitFor();
     await page.waitForFunction(()=>document.activeElement?.id==='retry-poll');
     assert.equal(await page.locator('#poll-deadline-value,.poll-option,#multi-vote').count(),0);
     await page.unroute('**/api/poll?id=*');
     await page.keyboard.press('Enter');
     await page.locator('#poll-final-results').waitFor();
     assert.equal(await page.locator('#poll-deadline-value').getAttribute('datetime'),iso);
     assert.equal(await page.evaluate(()=>document.activeElement?.classList.contains('poll-title')),true);
     assert.equal(await page.locator('.poll-option,#multi-vote,#close,#copy-poll').count(),0);
     const final=await view(visitor,h.base,id);assert.equal(final.closed,true);assert.equal(final.serverNow,expiresAt);assert.equal(final.expiresAt,expiresAt);
     await layout(page);
    }
    // Only the response is malformed; the real server state and permissions are unchanged.
    await page.route('**/api/poll?id=*',async route=>{
     const response=await route.fetch();const body=await response.json();
     await route.fulfill({response,json:{...body,expiresAt:'invalid'}});
    });
    await page.locator('#refresh').click();
    await page.locator('#published-deadline').waitFor();
    assert.match(await page.locator('#published-deadline').innerText(),/deadline time is unavailable|Время дедлайна недоступно/i);
    assert.equal(await page.locator('#poll-deadline-value,.poll-option,#close').count(),0);
    assert.deepEqual(errors,[]);
   }finally{await visitor.close();}
  }
 }finally{await owner.close();}
});
