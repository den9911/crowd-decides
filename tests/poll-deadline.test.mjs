import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID,createHash} from 'node:crypto';import {createApp} from '../server/index.mjs';import {MAX_DEADLINE_SPAN} from '../server/poll-deadline.mjs';
async function fixture(t){const dataDir=await mkdtemp(join(tmpdir(),'poll-deadline-'));let app,port,now=1_900_000_000_000;async function stop(){if(app){await new Promise(r=>app.server.close(r));app=null;}}t.after(async()=>{await stop();await rm(dataDir,{recursive:true,force:true});});return {dataDir,get db(){return app.db;},get now(){return now;},set now(v){now=v;},async start(){await stop();app=await createApp({dataDir,disableRateLimit:true,pollNow:()=>now});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));port=app.server.address().port;},async request(path,input,cookie){const r=await fetch(`http://127.0.0.1:${port}${path}`,{method:input?'POST':'GET',headers:{...(input?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(input?{body:JSON.stringify(input)}:{})});return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}};}
test('deadline boundary uses server time: just before accepts, at deadline refuses and commits closure',async t=>{
 const h=await fixture(t);await h.start();const expiresAt=h.now+1000,made=await h.request('/api/polls',{title:'Timed',options:['A','B'],expiresAt}),id=made.body.id;h.now=expiresAt-1;
 assert.equal((await h.request('/api/poll/vote',{id,choice:1})).status,200);h.now=expiresAt;
 const view=await h.request('/api/poll?id='+id);assert.equal(view.body.closed,true);assert.equal(view.body.expiresAt,expiresAt);assert.equal(view.body.serverNow,expiresAt);assert.equal(h.db.prepare('SELECT closed FROM polls').get().closed,0,'GET computes closure without writing');
 const refused=await h.request('/api/poll/vote',{id,choice:0});assert.equal(refused.status,409);assert.equal(refused.body.code,'POLL_CLOSED');assert.equal(h.db.prepare('SELECT closed FROM polls').get().closed,1,'refusal follows committed expiry update');assert.equal(h.db.prepare("SELECT COUNT(*) n FROM votes WHERE scope='poll'").get().n,1);
 h.now=expiresAt-500;await h.start();assert.equal((await h.request('/api/poll?id='+id)).body.closed,true,'persisted closed is sticky after restart/clock rollback');
});
test('same timed creation replays after expiry; changing its deadline is a conflict',async t=>{
 const h=await fixture(t);await h.start();const input={title:'One timed poll',options:['A','B'],requestId:randomUUID(),expiresAt:h.now+500},made=await h.request('/api/polls',input);h.now+=1000;await h.start();
 const replay=await h.request('/api/polls',input,made.cookie);assert.equal(replay.status,200);assert.deepEqual(replay.body,made.body);const changed=await h.request('/api/polls',{...input,expiresAt:input.expiresAt+10000},made.cookie);assert.equal(changed.status,409);assert.equal(changed.body.code,'POLL_REQUEST_CONFLICT');assert.equal(h.db.prepare('SELECT COUNT(*) n FROM polls').get().n,1);
});
test('bad deadline inputs create no poll or receipt and valid maximum span is accepted',async t=>{
 const h=await fixture(t);await h.start();const base={title:'Validate',options:['A','B']};
 for(const expiresAt of ['2030-01-01',{},[],false,0,-1,1.5,h.now,h.now-1,h.now+MAX_DEADLINE_SPAN+1,9_000_000_000_000_000])assert.equal((await h.request('/api/polls',{...base,expiresAt,requestId:randomUUID()})).status,400);
 assert.equal(h.db.prepare('SELECT COUNT(*) n FROM polls').get().n,0);assert.equal((await h.request('/api/polls',{...base,expiresAt:h.now+MAX_DEADLINE_SPAN})).status,201);
});
test('legacy fingerprint and nullable deadline survive upgrade; templates do not copy deadlines',async t=>{
 const h=await fixture(t);await h.start();const input={title:'Legacy',options:['A','B'],requestId:randomUUID()},made=await h.request('/api/polls',input),hash=createHash('sha256').update(JSON.stringify([input.title,input.options])).digest('hex');assert.equal(h.db.prepare('SELECT request_hash FROM polls').get().request_hash,hash);assert.equal((await h.request('/api/polls',{...input,expiresAt:null},made.cookie)).status,200);
 const timed=await h.request('/api/polls',{title:'Source deadline',options:['A','B'],expiresAt:h.now+1000},made.cookie),template=await h.request('/api/poll/template?id='+timed.body.id,undefined,made.cookie);assert.deepEqual(template.body,{title:'Source deadline',options:['A','B']});const child=await h.request('/api/polls',{...template.body,requestId:randomUUID()},made.cookie);assert.equal((await h.request('/api/poll?id='+child.body.id)).body.expiresAt,null);
 const view=await h.request('/api/poll?id='+made.body.id);assert.equal(view.body.expiresAt,null);assert.equal(view.body.closed,false);
});
test('a refused expiry write rolls back instead of claiming a persisted close; explicit Close is final',async t=>{
 const h=await fixture(t);await h.start();const made=await h.request('/api/polls',{title:'Rollback close',options:['A','B'],expiresAt:h.now+1000});h.now+=1000;
 h.db.exec("CREATE TRIGGER block_expiry BEFORE UPDATE OF closed ON polls BEGIN SELECT RAISE(ABORT,'expiry write refused'); END");const old=console.error,logs=[];console.error=(...args)=>logs.push(args);try{assert.equal((await h.request('/api/poll/vote',{id:made.body.id,choice:0})).status,500);}finally{console.error=old;}assert.deepEqual(logs,[['REQUEST_FAILED','DATABASE']]);assert(!JSON.stringify(logs).includes('expiry write refused'));
 assert.equal(h.db.prepare('SELECT closed FROM polls').get().closed,0);assert.equal(h.db.prepare("SELECT COUNT(*) n FROM votes WHERE scope='poll'").get().n,0);h.db.exec('DROP TRIGGER block_expiry');assert.equal((await h.request('/api/poll/close',{id:made.body.id},made.cookie)).status,200);assert.equal(h.db.prepare('SELECT closed FROM polls').get().closed,1);h.now-=500;assert.equal((await h.request('/api/poll?id='+made.body.id)).body.closed,true);
});
test('upgrade preserves an existing receipt, owner, votes and close flag; SQLite enforces deadline storage',async t=>{
 const h=await fixture(t),{DatabaseSync}=await import('node:sqlite'),legacy=new DatabaseSync(join(h.dataDir,'minute.sqlite')),requestId=randomUUID(),title='Before deadline migration',options=['A','B'],hash=createHash('sha256').update(JSON.stringify([title,options])).digest('hex');
 legacy.exec('CREATE TABLE polls(id TEXT PRIMARY KEY,title TEXT NOT NULL,options TEXT NOT NULL,owner TEXT NOT NULL,created INTEGER NOT NULL,closed INTEGER NOT NULL DEFAULT 0,request_id TEXT,request_hash TEXT); CREATE TABLE votes(scope TEXT NOT NULL,target TEXT NOT NULL,voter TEXT NOT NULL,choice TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(scope,target,voter))');legacy.prepare('INSERT INTO polls VALUES(?,?,?,?,?,?,?,?)').run('old',title,JSON.stringify(options),'old-owner',123,1,requestId,hash);
 legacy.prepare('INSERT INTO votes VALUES(?,?,?,?,?)').run('poll','old','voter','1',124);legacy.close();await writeFile(join(h.dataDir,'session-key'),'a'.repeat(64));
 for(let i=0;i<2;i++){await h.start();assert.deepEqual({...h.db.prepare('SELECT * FROM polls').get()},{id:'old',title,options:JSON.stringify(options),owner:'old-owner',created:123,closed:1,request_id:requestId,request_hash:hash,expires_at:null,hide_results_until_close:0,vote_mode:'single',poll_kind:null});const view=await h.request('/api/poll?id=old');assert.equal(view.body.closed,true);assert.deepEqual(view.body.counts,[{choice:'1',count:1}]);assert.equal(view.body.expiresAt,null);}
 for(const invalid of [-1,1.25,'not-a-date',8_640_000_000_000_001])assert.throws(()=>h.db.prepare('UPDATE polls SET expires_at=? WHERE id=?').run(invalid,'old'),/CHECK constraint/);assert.equal(h.db.prepare('SELECT expires_at FROM polls').get().expires_at,null);
});

import {publishPoll} from '../server/poll-publication.mjs';

test('publication validates its injected clock inside the transaction and replay never samples it',async t=>{
 const h=await fixture(t);await h.start();
 const draft={sid:'owner',title:'Clock boundary',choices:['A','B'],mode:'single',slots:null,requestId:randomUUID(),expiresAt:h.now+1000,hideResults:false};
 let samples=0,quota=0,sample=h.now+0.5;
 const deps={db:h.db,pollNow:()=>{samples++;return sample;},beforeInsert:()=>{quota++;}};
 for(const invalid of [h.now+0.5,NaN,Infinity,'1900000000000',null,8_640_000_000_000_001]){
  sample=invalid;
  assert.throws(()=>publishPoll(deps,draft),/Invalid poll timestamp/);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM polls').get().n,0);
 }
 assert.equal(samples,6);assert.equal(quota,0);
 sample=draft.expiresAt;
 assert.throws(()=>publishPoll(deps,draft),{status:400});
 assert.equal(quota,0);
 sample=draft.expiresAt-1;
 const made=publishPoll(deps,draft);
 assert.equal(made.replayed,false);assert.equal(samples,8);assert.equal(quota,1);
 assert.equal(h.db.prepare('SELECT created FROM polls WHERE id=?').get(made.id).created,sample);
 sample=NaN;
 assert.deepEqual(publishPoll(deps,draft),{id:made.id,replayed:true});
 assert.equal(samples,8);assert.equal(quota,1);
 assert.equal(h.db.prepare('SELECT COUNT(*) n FROM polls').get().n,1);
});
