import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,copyFile,mkdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createApp} from '../server/index.mjs';
import {readStoredPollOptions,storedTextOptions,storedPollChoice,checkedPollCounts} from '../server/poll-options.mjs';

const now=Date.UTC(2026,11,12,12),day=86400000;
const backupScript=fileURLToPath(new URL('../ops/backup.mjs',import.meta.url));
const options=['Zulu','Cafe\u0301','한글'];
const canonical=['Zulu','Café','한글'];
const inputs=[
 {title:'Single / Один',options,requestId:randomUUID()},
 {title:'Multiple / Несколько',mode:'multiple',options,requestId:randomUUID()},
 {title:'Meeting / Встреча',mode:'meeting',slots:[now+3*day,now+2*day,now+4*day],expiresAt:now+day,requestId:randomUUID()}
];
const votes=[{choice:1},{choices:[2,0]},{slot:1}];
const expectedChoices=['1',[0,2],'1'];
const expectedCounts=[[{choice:'1',count:1}],[{choice:'0',count:1},{choice:'2',count:1}],[{choice:'1',count:1}]];

async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'poll-storage-identity-'));
 const dir=join(root,'source');await mkdir(dir);
 let app,base;
 async function stop(){if(app){await new Promise((resolve,reject)=>app.server.close(error=>error?reject(error):resolve()));app=null;}}
 async function start(dataDir=dir){await stop();app=await createApp({dataDir,disableRateLimit:true,appId:'decide',pollNow:()=>now});await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+app.server.address().port;}
 t.after(async()=>{await stop();await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 async function request(path,input,cookie){
  const res=await fetch(base+path,{method:input?'POST':'GET',headers:{...(input?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(input?{body:JSON.stringify(input)}:{})});
  return {status:res.status,body:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0],cache:res.headers.get('cache-control')};
 }
 return {root,dir,start,stop,request,get db(){return app.db;}};
}

function snapshot(db){
 const queries=[
  'SELECT * FROM polls ORDER BY id',
  "SELECT * FROM votes WHERE scope='poll' ORDER BY target,voter",
  'SELECT * FROM poll_multi_ballots ORDER BY poll_id,voter',
  'SELECT * FROM poll_meeting_slots ORDER BY poll_id,position',
  'SELECT * FROM poll_meeting_votes ORDER BY poll_id,voter'
 ];
 return queries.map(sql=>db.prepare(sql).all().map(row=>({...row})));
}
async function ownerSession(h){const r=await h.request('/api/config');assert.equal(r.status,200);assert.ok(r.cookie);return r.cookie;}

test('typed creation receipts and vote-close races retain one identity and one committed ballot',async t=>{
 const h=await fixture(t);await h.start();const owner=await ownerSession(h);
 for(let i=0;i<inputs.length;i++){
  const input={...inputs[i],requestId:randomUUID(),hideResultsUntilClose:true};
  const creations=await Promise.all(Array.from({length:8},()=>h.request('/api/polls',input,owner)));
  assert.equal(creations.filter(r=>r.status===201).length,1);
  assert.equal(creations.filter(r=>r.status===200).length,7);
  const id=creations[0].body.id;assert.ok(creations.every(r=>r.body.id===id));
  const conflict=await h.request('/api/polls',{...input,title:'Changed'},owner);
  assert.equal(conflict.status,409);assert.equal(conflict.body.code,'POLL_REQUEST_CONFLICT');
  assert.equal((await h.request('/api/polls',input)).status,403);
  const voter=await ownerSession(h);
  const responses=await Promise.all([
   h.request('/api/poll/vote',{id,...votes[i]},voter),
   h.request('/api/poll/vote',{id,...votes[i]},voter),
   h.request('/api/poll/close',{id},owner)
  ]);
  assert.equal(responses[2].status,200);
  assert.ok(responses.slice(0,2).every(r=>[200,409].includes(r.status)));
  const accepted=responses.slice(0,2).filter(r=>r.status===200).length;
  assert.ok(accepted<=1);
  const final=await h.request('/api/poll?id='+id,null,voter);
  assert.equal(final.body.closed,true);
  assert.deepEqual(final.body.choice,accepted?expectedChoices[i]:null);
  assert.deepEqual(final.body.counts,accepted?expectedCounts[i]:[]);
  assert.equal((await h.request('/api/poll/vote',{id,...votes[i]},voter)).body.code,'POLL_CLOSED');
  const before=snapshot(h.db);
  assert.equal((await h.request('/api/poll/close',{id},owner)).status,200);
  assert.deepEqual(snapshot(h.db),before);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM polls WHERE request_id=?').get(input.requestId).n,1);
 }
 assert.equal(h.db.prepare('SELECT COUNT(*) n FROM polls').get().n,3);
 assert.deepEqual(h.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('legacy rows and all typed receipts survive real SQLite backup CLI and matching session-key restore',async t=>{
 const h=await fixture(t);
 const old=new DatabaseSync(join(h.dir,'minute.sqlite'));
 const legacyOptions='["Первый","Second"]';
 try{
  old.exec("CREATE TABLE polls(id TEXT PRIMARY KEY,title TEXT NOT NULL,options TEXT NOT NULL,owner TEXT NOT NULL,created INTEGER NOT NULL); CREATE TABLE votes(scope TEXT NOT NULL,target TEXT NOT NULL,voter TEXT NOT NULL,choice TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,PRIMARY KEY(scope,target,voter))");
  old.prepare('INSERT INTO polls VALUES(?,?,?,?,?)').run('legacy','Old poll',legacyOptions,'old-owner',123);
  old.prepare('INSERT INTO votes VALUES(?,?,?,?,?)').run('poll','legacy','old-voter','1',124);
 }finally{old.close();}
 await writeFile(join(h.dir,'session-key'),'a'.repeat(64),{mode:0o600});
 await h.start();
 const owner=await ownerSession(h),records=[];
 for(let i=0;i<inputs.length;i++){
  const input={...inputs[i],requestId:randomUUID(),hideResultsUntilClose:true};
  const created=await h.request('/api/polls',input,owner);assert.equal(created.status,201);
  const id=created.body.id;
  const vote=await h.request('/api/poll/vote',{id,...votes[i]});assert.equal(vote.status,200);
  assert.equal(vote.body.counts,null);
  assert.equal((await h.request('/api/poll/close',{id},owner)).status,200);
  const view=await h.request('/api/poll?id='+id,null,vote.cookie);
  assert.deepEqual(view.body.choice,expectedChoices[i]);assert.deepEqual(view.body.counts,expectedCounts[i]);
  if(i<2)assert.deepEqual(view.body.options,canonical);
  else assert.deepEqual(view.body.slots,[now+2*day,now+3*day,now+4*day]);
  records.push({input,id,voter:vote.cookie,view:view.body});
 }
 const legacy=await h.request('/api/poll?id=legacy');assert.equal(legacy.status,200);
 assert.deepEqual(legacy.body.options,JSON.parse(legacyOptions));assert.deepEqual(legacy.body.counts,[{choice:'1',count:1}]);assert.equal(legacy.body.mode,undefined);
 const before=snapshot(h.db);
 const sourceKey=await readFile(join(h.dir,'session-key'));
 await h.stop();
 const restored=join(h.root,'restored');await mkdir(restored);
 await promisify(execFile)(process.execPath,[backupScript,join(restored,'minute.sqlite')],{env:{...process.env,DATA_DIR:h.dir}});
 await copyFile(join(h.dir,'session-key'),join(restored,'session-key'));
 await h.start(restored);
 assert.deepEqual(snapshot(h.db),before);
 assert.deepEqual(await readFile(join(restored,'session-key')),sourceKey);
 assert.equal(h.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 assert.deepEqual(h.db.prepare('PRAGMA foreign_key_check').all(),[]);
 assert.equal(h.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'polls_type_pair_%_v1'").get().n,2);
 for(const {input,id,voter,view} of records){
  assert.deepEqual((await h.request('/api/poll?id='+id,null,voter)).body,view);
  assert.equal((await h.request('/api/poll?id='+id,null,owner)).body.isOwner,true);
  const guest=await h.request('/api/poll?id='+id);assert.equal(guest.body.isOwner,false);assert.equal(guest.body.choice,null);
  const replay=await h.request('/api/polls',input,owner);assert.equal(replay.status,200);assert.equal(replay.body.id,id);
  assert.equal((await h.request('/api/polls',input)).status,403);
 }
 assert.deepEqual((await h.request('/api/poll?id=legacy')).body,legacy.body);
 assert.deepEqual(snapshot(h.db),before);
 await h.start();assert.deepEqual(snapshot(h.db),before);
 assert.equal(h.db.prepare('SELECT options FROM polls WHERE id=?').get('legacy').options,legacyOptions);
});

test('corrupt positional mappings and receipt drift are refused without renumbering or rewriting data',async t=>{
 const h=await fixture(t);await h.start();const owner=await ownerSession(h);
 const input={...inputs[2],requestId:randomUUID()};
 const made=await h.request('/api/polls',input,owner);assert.equal(made.status,201);
 const id=made.body.id;
 const voter=await h.request('/api/poll/vote',{id,slot:2});assert.equal(voter.status,200);
 // An unreferenced position disappears in a damaged historical file; compacting
 // this sequence would display index 2 against the wrong (or absent) slot.
 h.db.prepare('DELETE FROM poll_meeting_slots WHERE poll_id=? AND position=1').run(id);
 const before=snapshot(h.db);
 for(const [path,payload,cookie] of [
  ['/api/poll?id='+id,null,voter.cookie],['/api/poll/vote',{id,slot:1},owner],
  ['/api/poll/close',{id},owner],['/api/polls',input,owner]
 ]){
  const r=await h.request(path,payload,cookie);assert.equal(r.status,500,path);assert.deepEqual(Object.keys(r.body),['error']);
 }
 assert.deepEqual(snapshot(h.db),before);
 await h.start();assert.deepEqual(snapshot(h.db),before);
 assert.equal((await h.request('/api/poll?id='+id)).status,500);
 const plain={...inputs[0],requestId:randomUUID()};
 const ordinary=await h.request('/api/polls',plain,owner);assert.equal(ordinary.status,201);
 const other=ordinary.body.id;
 h.db.prepare('UPDATE polls SET options=? WHERE id=?').run(JSON.stringify([...canonical].reverse()),other);
 const drift=snapshot(h.db);
 assert.equal((await h.request('/api/polls',plain,owner)).status,500);
 assert.equal((await h.request('/api/polls',plain)).status,403);
 assert.deepEqual(snapshot(h.db),drift);
 h.db.prepare('UPDATE polls SET options=? WHERE id=?').run('{"invalid":true}',other);
 const malformed=snapshot(h.db);
 for(const [path,payload] of [['/api/poll?id='+other,null],['/api/poll/template?id='+other,null],['/api/poll/vote',{id:other,choice:0}],['/api/poll/close',{id:other}]]){
  assert.equal((await h.request(path,payload,owner)).status,500,path);
 }
 assert.deepEqual(snapshot(h.db),malformed);
 const independent=await h.request('/api/polls',{title:'Still available',options:['A','B']},owner);assert.equal(independent.status,201);
});

test('stored option adapter rejects invalid positions and exposed indices, preserving literal order',()=>{
 assert.deepEqual(storedTextOptions(JSON.stringify(canonical),'single'),canonical);
 assert.deepEqual(storedTextOptions('[]','meeting'),[]);
 for(const raw of ['null','{}','[]','["A"]','["A",2]',JSON.stringify(Array(7).fill('X')),JSON.stringify(['A','B'.repeat(81)])]){
  assert.throws(()=>storedTextOptions(raw,'single'));
 }
 assert.throws(()=>storedTextOptions('["A","B"]','meeting'));
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE poll_meeting_slots(poll_id TEXT,position INTEGER,starts_at INTEGER)');
  const put=db.prepare('INSERT INTO poll_meeting_slots VALUES(?,?,?)');
  put.run('p',0,now+day);put.run('p',1,now+2*day);
  assert.deepEqual(readStoredPollOptions(db,{id:'p',options:'[]'},'meeting').slots,[now+day,now+2*day]);
  put.run('p',3,now+3*day);assert.throws(()=>readStoredPollOptions(db,{id:'p',options:'[]'},'meeting'));
 }finally{db.close();}
 assert.equal(storedPollChoice({choice:'1'},'single',3),'1');
 assert.deepEqual(storedPollChoice({choices:'[0,2]'},'multiple',3),[0,2]);
 assert.equal(storedPollChoice({slot_index:1},'meeting',3),'1');
 assert.throws(()=>storedPollChoice({choice:'3'},'single',3));
 assert.throws(()=>storedPollChoice({choices:'[2,0]'},'multiple',3));
 assert.throws(()=>storedPollChoice({slot_index:3},'meeting',3));
 assert.equal(checkedPollCounts(null,3),null);
 assert.throws(()=>checkedPollCounts([{choice:'3',count:1}],3));
 assert.throws(()=>checkedPollCounts([{choice:'1',count:1},{choice:'1',count:1}],3));
});
