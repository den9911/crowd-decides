import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {storedPollType,installPollTypeGuard} from '../server/poll-type.mjs';

test('additive type guard is idempotent and rejects contradictory pairs without rewriting historical rows',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`CREATE TABLE polls(id TEXT PRIMARY KEY, vote_mode TEXT NOT NULL DEFAULT 'single' CHECK(vote_mode IN ('single','multiple')), poll_kind TEXT CHECK(poll_kind IS NULL OR poll_kind='meeting'));
    INSERT INTO polls(id) VALUES('legacy');
    INSERT INTO polls VALUES('multi','multiple',NULL),('meeting','single','meeting'),('old-invalid','multiple','meeting');`);
  const rows=()=>db.prepare('SELECT id,vote_mode,poll_kind FROM polls ORDER BY id').all().map(row=>({...row}));
  const before=rows();
  installPollTypeGuard(db);installPollTypeGuard(db);
  assert.deepEqual(rows(),before);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'polls_type_pair_%_v1'").get().n,2);
  assert.throws(()=>db.exec("INSERT INTO polls VALUES('bad','multiple','meeting')"),/invalid poll type pair/);
  assert.throws(()=>db.exec("UPDATE polls SET poll_kind='meeting' WHERE id='multi'"),/invalid poll type pair/);
  assert.throws(()=>db.exec("UPDATE polls SET vote_mode='multiple' WHERE id='meeting'"),/invalid poll type pair/);
  assert.deepEqual(rows(),before);
  for(const [id,type] of [['legacy','single'],['multi','multiple'],['meeting','meeting']]){
   assert.equal(storedPollType(db.prepare('SELECT vote_mode,poll_kind FROM polls WHERE id=?').get(id)),type);
  }
  assert.throws(()=>storedPollType(db.prepare('SELECT vote_mode,poll_kind FROM polls WHERE id=?').get('old-invalid')),/Invalid stored poll type/);
  assert.throws(()=>storedPollType({vote_mode:'unknown',poll_kind:null}),/Invalid stored poll type/);
  db.exec("INSERT INTO polls VALUES('new','single','meeting')");
  assert.equal(storedPollType(db.prepare('SELECT vote_mode,poll_kind FROM polls WHERE id=?').get('new')),'meeting');
  // Recovery is explicit; startup never guesses how to repair a historical row.
  db.exec("UPDATE polls SET vote_mode='single' WHERE id='old-invalid'");
  assert.equal(storedPollType(db.prepare('SELECT vote_mode,poll_kind FROM polls WHERE id=?').get('old-invalid')),'meeting');
  const plan=db.prepare('EXPLAIN QUERY PLAN SELECT vote_mode,poll_kind FROM polls WHERE id=?').all('new');
  assert.ok(plan.some(row=>row.detail.includes('SEARCH')&&row.detail.includes('INDEX')),JSON.stringify(plan));
 }finally{db.close();}
});

test('restart preserves valid typed ballots and receipts; ambiguous historical poll fails closed without blocking other polls',async t=>{
 const {createApp}=await import('../server/index.mjs');
 const dataDir=await mkdtemp(join(tmpdir(),'poll-type-upgrade-'));
 const now=Date.UTC(2026,11,12,12),day=86400000;
 let app,base;
 async function stop(){if(app){await new Promise(resolve=>app.server.close(resolve));app=null;}}
 async function start(){await stop();app=await createApp({dataDir,disableRateLimit:true,appId:'decide',pollNow:()=>now});await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+app.server.address().port;}
 t.after(async()=>{await stop();await rm(dataDir,{recursive:true,force:true});});
 async function request(path,input,cookie){
  const response=await fetch(base+path,{method:input?'POST':'GET',headers:{...(input?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(input?{body:JSON.stringify(input)}:{})});
  return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
 }
 await start();
 const single={title:'Кот / cat',options:['Да','No'],requestId:randomUUID()};
 const multiple={...single,mode:'multiple',requestId:randomUUID()};
 const meeting={title:'Встреча / meeting',mode:'meeting',slots:[now+2*day,now+3*day],expiresAt:now+day,requestId:randomUUID()};
 const inputs=[single,multiple,meeting,{...meeting,requestId:randomUUID()}];
 const created=[];let owner;
 for(const input of inputs){const made=await request('/api/polls',input,owner);assert.equal(made.status,201);owner??=made.cookie;created.push(made.body.id);}
 const ballots=[{choice:1},{choices:[0,1]},{slot:1},{slot:0}];
 const voters=[];
 for(let i=0;i<created.length;i++){const vote=await request('/api/poll/vote',{id:created[i],...ballots[i]});assert.equal(vote.status,200);voters.push(vote.cookie);}
 const valid=created.slice(0,3),broken=created[3];
 const views=[];
 for(let i=0;i<valid.length;i++){const view=await request('/api/poll?id='+valid[i],null,voters[i]);assert.equal(view.status,200);views.push(view.body);}
 assert.equal(views[0].mode,undefined);assert.equal(views[1].mode,'multiple');assert.equal(views[2].mode,'meeting');
 // Reproduce a file written before the pair guard existed, without touching production data.
 app.db.exec('DROP TRIGGER polls_type_pair_insert_v1; DROP TRIGGER polls_type_pair_update_v1');
 app.db.prepare("UPDATE polls SET vote_mode='multiple' WHERE id=?").run(broken);
 const snapshot=()=>app.db.prepare('SELECT id,title,options,owner,created,request_id,request_hash,expires_at,hide_results_until_close,vote_mode,poll_kind,closed FROM polls ORDER BY id').all().map(row=>({...row}));
 const before=snapshot();
 await start();assert.deepEqual(snapshot(),before);
 for(let i=0;i<valid.length;i++){
  const view=await request('/api/poll?id='+valid[i],null,voters[i]);assert.equal(view.status,200);assert.deepEqual(view.body,views[i]);
  const replay=await request('/api/polls',inputs[i],owner);assert.equal(replay.status,200);assert.equal(replay.body.id,valid[i]);
 }
 for(const [path,input,cookie] of [
  ['/api/poll?id='+broken,null,voters[3]],['/api/poll/vote',{id:broken,slot:1},voters[3]],
  ['/api/poll/close',{id:broken},owner],['/api/poll/template?id='+broken,null,owner],['/api/polls',inputs[3],owner]
 ]){
  const failed=await request(path,input,cookie);assert.equal(failed.status,500,path);assert.deepEqual(Object.keys(failed.body),['error']);
 }
 const strangerClose=await request('/api/poll/close',{id:broken});
 assert.equal(strangerClose.status,403);
 assert.deepEqual(strangerClose.body,{code:'OWNER_SESSION_REQUIRED',error:'Только исходная сессия создателя может управлять опросом.'});
 assert.equal((await request('/api/poll/template?id='+broken)).status,403);
 assert.equal((await request('/api/polls',inputs[3])).status,403);
 assert.deepEqual(snapshot(),before);
 assert.equal(app.db.prepare('SELECT COUNT(*) n FROM poll_meeting_votes WHERE poll_id=?').get(broken).n,1);
 assert.throws(()=>app.db.prepare("UPDATE polls SET vote_mode='multiple' WHERE id=?").run(valid[2]),/invalid poll type pair/);
 assert.equal((await request('/api/polls',{title:'Independent poll',options:['A','B']})).status,201);
 assert.deepEqual(app.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
