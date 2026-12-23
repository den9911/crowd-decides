import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';
import {randomUUID} from 'node:crypto';
test('lost, unrelated and forged sessions get a fixed explanation; retries never grant access or alter the poll',async t=>{
 const dataDir=await mkdtemp(join(tmpdir(),'poll-access-')),app=await createApp({dataDir,disableRateLimit:true});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>app.server.close(r));await rm(dataDir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.server.address().port}`;
 async function request(path,input,cookie){const res=await fetch(base+path,{method:input?'POST':'GET',headers:{...(cookie?{cookie}:{}),...(input?{'Content-Type':'application/json'}:{})},...(input?{body:JSON.stringify(input)}:{})});return {status:res.status,body:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};}
 const made=await request('/api/polls',{title:'Original private wording',options:['Yes','No']}),id=made.body.id,original=app.db.prepare('SELECT * FROM polls WHERE id=?').get(id);
 const lost=await request('/api/poll?id='+id);assert.equal(lost.body.isOwner,false);assert.equal(lost.body.closed,false);
 const forged=made.cookie.slice(0,made.cookie.lastIndexOf('.')+1)+'0'.repeat(64);
 for(const cookie of [undefined,lost.cookie,forged])for(let repeat=0;repeat<3;repeat++){
  const close=await request('/api/poll/close',{id,owner:original.owner,isOwner:true},cookie),copy=await request('/api/poll/template?id='+id,null,cookie);
  for(const result of [close,copy]){
   assert.equal(result.status,403);assert.equal(result.body.code,'OWNER_SESSION_REQUIRED');
   assert.deepEqual(Object.keys(result.body).sort(),['code','error']);
   assert(!JSON.stringify(result.body).includes(original.owner));assert(!JSON.stringify(result.body).includes(original.title));
  }
 }
 assert.deepEqual(app.db.prepare('SELECT * FROM polls WHERE id=?').get(id),original);assert.equal(app.db.prepare('SELECT COUNT(*) n FROM polls').get().n,1);
 const vote=await request('/api/poll/vote',{id,choice:0},lost.cookie);assert.equal(vote.status,200);assert.equal(vote.body.choice,'0');assert.equal(vote.body.isOwner,false);
 const owner=await request('/api/poll?id='+id,null,made.cookie);assert.equal(owner.body.isOwner,true);
 assert.equal((await request('/api/poll/close',{id},made.cookie)).body.closed,true);
});

test('poll responses expose only contract fields and the requesting session ballot for every mode',async t=>{
 const dataDir=await mkdtemp(join(tmpdir(),'poll-projection-')),now=Date.UTC(2026,11,23,12);
 const app=await createApp({dataDir,disableRateLimit:true,appId:'decide',pollNow:()=>now});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>app.server.close(r));await rm(dataDir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.server.address().port;
 async function request(path,input,cookie){
  const res=await fetch(base+path,{method:input?'POST':'GET',headers:{...(cookie?{cookie}:{}),...(input?{'Content-Type':'application/json'}:{})},...(input?{body:JSON.stringify(input)}:{})});
  assert.equal(res.headers.get('cache-control'),'no-store');
  return {status:res.status,body:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
 }
 const slots=[now+86400000,now+172800000],expiresAt=now+3600000;
 for(const [mode,fields,ballot,choice,extra,counts] of [
  ['single',{options:['A','B']},{choice:1},'1',{},[{choice:'1',count:1}]],
  ['multiple',{options:['A','B']},{choices:[0,1]},[0,1],{mode:'multiple',ballotCount:null},[{choice:'0',count:1},{choice:'1',count:1}]],
  ['meeting',{slots,expiresAt},{slot:1},'1',{mode:'meeting',slots},[{choice:'1',count:1}]]
 ]){
  const input={title:'Shared poll '+mode,mode,...fields,requestId:randomUUID(),hideResultsUntilClose:true};
  const made=await request('/api/polls',input);
  assert.equal(made.status,201);
  const {id}=made.body,owner=made.cookie;
  assert.deepEqual(made.body,{id});
  const baseView={id,title:input.title,options:fields.options??[],counts:null,resultsVisible:false,
   choice:null,closed:false,isOwner:false,expiresAt:fields.expiresAt??null,serverNow:now,...extra};
  const vote=await request('/api/poll/vote',{id,...ballot});
  assert.equal(vote.status,200);
  assert.deepEqual(vote.body,{...baseView,choice});
  for(const [cookie,expected] of [[owner,{...baseView,isOwner:true}],[vote.cookie,{...baseView,choice}],[undefined,baseView]]){
   const view=await request('/api/poll?id='+id,null,cookie);
   assert.equal(view.status,200);assert.deepEqual(view.body,expected);
  }
  const replay=await request('/api/polls',input,owner);
  assert.equal(replay.status,200);assert.deepEqual(replay.body,{id});
  const refused=await request('/api/polls',input,vote.cookie);
  assert.equal(refused.status,403);assert.equal(refused.body.code,'OWNER_SESSION_REQUIRED');
  assert.deepEqual(Object.keys(refused.body).sort(),['code','error']);
  const template=await request('/api/poll/template?id='+id,null,owner);
  if(mode==='meeting'){assert.equal(template.status,400);assert.deepEqual(Object.keys(template.body),['error']);}
  else {assert.equal(template.status,200);assert.deepEqual(template.body,{title:input.title,options:fields.options});}
  const denied=await request('/api/poll/template?id='+id,null,vote.cookie);
  assert.equal(denied.status,403);assert.equal(denied.body.code,'OWNER_SESSION_REQUIRED');
  assert.deepEqual(Object.keys(denied.body).sort(),['code','error']);
  const closed=await request('/api/poll/close',{id},owner);
  const visible={...baseView,closed:true,resultsVisible:true,counts,...(mode==='multiple'?{ballotCount:1}:{})};
  assert.equal(closed.status,200);assert.deepEqual(closed.body,{...visible,isOwner:true});
  assert.deepEqual((await request('/api/poll?id='+id,null,vote.cookie)).body,{...visible,choice});
  assert.deepEqual((await request('/api/poll?id='+id)).body,visible);
 }
});
