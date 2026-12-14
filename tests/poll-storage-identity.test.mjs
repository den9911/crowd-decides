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

async function fixture(t,clock=()=>now){
 const root=await mkdtemp(join(tmpdir(),'poll-storage-identity-'));
 const dir=join(root,'source');await mkdir(dir);
 let app,base;
 async function stop(){if(app){await new Promise((resolve,reject)=>app.server.close(error=>error?reject(error):resolve()));app=null;}}
 async function start(dataDir=dir){await stop();app=await createApp({dataDir,disableRateLimit:true,appId:'decide',pollNow:clock});await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+app.server.address().port;}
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

test('copy and source votes keep independent positional identities across concurrent creation and restart',async t=>{
 const h=await fixture(t);await h.start();const owner=await ownerSession(h),copyOwner=await ownerSession(h);
 const input={title:'Source / Источник',options,mode:'multiple',requestId:randomUUID()};
 const made=await h.request('/api/polls',input,owner);assert.equal(made.status,201);const id=made.body.id;
 const template=await h.request('/api/poll/template?id='+id,null,owner);
 assert.equal(template.status,200);assert.deepEqual(template.body,{title:input.title,options:canonical});
 assert.equal((await h.request('/api/poll/template?id='+id,null,copyOwner)).status,403);
 const copyInput={...template.body,requestId:randomUUID()};
 const voter=await ownerSession(h);
 const [first,second,ballot]=await Promise.all([
  h.request('/api/polls',copyInput,copyOwner),h.request('/api/polls',copyInput,copyOwner),
  h.request('/api/poll/vote',{id,choices:[2,0]},voter)
 ]);
 assert.deepEqual([first.status,second.status].sort(),[200,201]);assert.equal(first.body.id,second.body.id);
 const copyId=first.body.id;assert.notEqual(copyId,id);assert.equal(ballot.status,200);
 const empty=await h.request('/api/poll?id='+copyId,null,voter);
 assert.deepEqual(empty.body.counts,[]);assert.equal(empty.body.choice,null);
 assert.equal((await h.request('/api/poll/vote',{id:copyId,choice:1},voter)).status,200);
 const before=snapshot(h.db);
 await h.start();
 assert.deepEqual(snapshot(h.db),before);
 const source=await h.request('/api/poll?id='+id,null,voter),copy=await h.request('/api/poll?id='+copyId,null,voter);
 assert.deepEqual(source.body.options,canonical);assert.deepEqual(copy.body.options,canonical);
 assert.deepEqual(source.body.choice,[0,2]);assert.equal(copy.body.choice,'1');
 assert.deepEqual(source.body.counts,expectedCounts[1]);assert.deepEqual(copy.body.counts,[{choice:'1',count:1}]);
 assert.equal((await h.request('/api/poll?id='+copyId,null,owner)).body.isOwner,false);
 assert.equal((await h.request('/api/poll?id='+id,null,copyOwner)).body.isOwner,false);
 assert.deepEqual(h.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('damaged multiple ballots cannot inflate visible counts or reveal hidden aggregates',async t=>{
 const h=await fixture(t);await h.start();const owner=await ownerSession(h);
 const made=await h.request('/api/polls',{title:'Hidden',options,mode:'multiple',hideResultsUntilClose:true},owner);
 assert.equal(made.status,201);const id=made.body.id;
 const voter=await h.request('/api/poll/vote',{id,choices:[0,2]});assert.equal(voter.status,200);
 const edit=h.db.prepare('UPDATE poll_multi_ballots SET choices=? WHERE poll_id=?');
 for(const bad of ['[1,1]','[2,0]','["1"]','[1.0]','[]','[3]','{}','oops']){
  edit.run(bad,id);const before=snapshot(h.db);
  const hidden=await h.request('/api/poll?id='+id,null,owner);
  assert.equal(hidden.status,200);assert.equal(hidden.body.counts,null);assert.equal(hidden.body.ballotCount,null);
  const close=await h.request('/api/poll/close',{id},owner);
  assert.equal(close.status,500);assert.deepEqual(Object.keys(close.body),['error']);
  assert.deepEqual(snapshot(h.db),before);
 }
 edit.run('[0,2]',id);assert.equal((await h.request('/api/poll/close',{id},owner)).status,200);
 edit.run('[1,1]',id);const before=snapshot(h.db);
 await h.start();assert.deepEqual(snapshot(h.db),before);
 const guest=await h.request('/api/poll?id='+id);assert.equal(guest.status,500);
 assert.deepEqual(Object.keys(guest.body),['error']);assert.deepEqual(snapshot(h.db),before);
});

test('poll and ballot timestamps use the deadline authority clock without changing receipt hashes',async t=>{
 let clock=now;const h=await fixture(t,()=>clock);await h.start();const owner=await ownerSession(h);
 const records=[];
 for(let i=0;i<inputs.length;i++){
  clock=now+i*1000;
  const input={...inputs[i],expiresAt:now+day,requestId:randomUUID(),created:1};
  const made=await h.request('/api/polls',input,owner);assert.equal(made.status,201);
  const id=made.body.id,created=clock;
  const row=h.db.prepare('SELECT created,expires_at,request_hash FROM polls WHERE id=?').get(id);
  assert.equal(row.created,created);assert.equal(row.expires_at,now+day);
  clock+=500;
  assert.equal((await h.request('/api/poll/vote',{id,...votes[i]})).status,200);
  const sql=i===0?"SELECT created FROM votes WHERE scope='poll' AND target=?":i===1?'SELECT created FROM poll_multi_ballots WHERE poll_id=?':'SELECT created FROM poll_meeting_votes WHERE poll_id=?';
  assert.equal(h.db.prepare(sql).get(id).created,clock);
  records.push({input,id,row:{...row}});
 }
 clock=now+day;
 for(const {input,id,row} of records){
  const replay=await h.request('/api/polls',input,owner);assert.equal(replay.status,200);assert.equal(replay.body.id,id);
  const view=await h.request('/api/poll?id='+id);assert.equal(view.body.closed,true);assert.equal(view.body.expiresAt,now+day);
  assert.deepEqual({...h.db.prepare('SELECT created,expires_at,request_hash FROM polls WHERE id=?').get(id)},row);
 }
 const id=records[0].id;
 h.db.prepare('UPDATE polls SET created=? WHERE id=?').run('damaged',id);
 const before=snapshot(h.db);
 assert.equal((await h.request('/api/poll?id='+id)).status,500);
 assert.equal((await h.request('/api/polls',records[0].input,owner)).status,500);
 assert.deepEqual(snapshot(h.db),before);
 clock=NaN;
 const bad=await h.request('/api/polls',{title:'Bad clock',options:['A','B']},owner);
 assert.equal(bad.status,500);assert.deepEqual(snapshot(h.db),before);
});


test('typed votes use one transaction clock at expiry; retries preserve first timestamps and closure',async t=>{
 let clock=now,sequence=[],samples=0;
 const h=await fixture(t,()=>{samples++;return sequence.length?sequence.shift():clock;});
 await h.start();const owner=await ownerSession(h);
 for(let i=0;i<inputs.length;i++){
  clock=now+i*1000;const createdAt=clock,expiresAt=now+day;
  const input={...inputs[i],expiresAt,requestId:randomUUID(),hideResultsUntilClose:true};
  const created=await h.request('/api/polls',input,owner);assert.equal(created.status,201);
  const id=created.body.id;
  const receipt={...h.db.prepare('SELECT created,expires_at,request_hash FROM polls WHERE id=?').get(id)};
  assert.equal(receipt.created,createdAt);assert.equal(receipt.expires_at,expiresAt);
  const voterA=await ownerSession(h),voterB=await ownerSession(h);
  sequence=[expiresAt-1,expiresAt];clock=expiresAt;
  const beforeSamples=samples;
  const results=await Promise.all([voterA,voterB].map(cookie=>h.request('/api/poll/vote',{id,...votes[i]},cookie)));
  assert.equal(samples-beforeSamples,2,'one clock sample per vote transaction');
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const accepted=results.findIndex(r=>r.status===200),winner=results[accepted].body;
  assert.equal(winner.serverNow,expiresAt-1);assert.equal(winner.closed,false);
  assert.equal(winner.counts,null);assert.deepEqual(winner.choice,expectedChoices[i]);
  assert.equal(results[1-accepted].body.code,'POLL_CLOSED');
  const sql=i===0?"SELECT created FROM votes WHERE scope='poll' AND target=?":i===1?'SELECT created FROM poll_multi_ballots WHERE poll_id=?':'SELECT created FROM poll_meeting_votes WHERE poll_id=?';
  assert.deepEqual(h.db.prepare(sql).all(id).map(row=>row.created),[expiresAt-1]);
  assert.equal(h.db.prepare('SELECT closed FROM polls WHERE id=?').get(id).closed,1);
  // A rollback of the wall clock cannot undo a persisted close.
  clock=expiresAt-1000;
  const final=await h.request('/api/poll?id='+id,null,[voterA,voterB][accepted]);
  assert.equal(final.body.closed,true);assert.deepEqual(final.body.counts,expectedCounts[i]);
  clock=expiresAt;const beforeReplay=samples;
  const replays=await Promise.all(Array.from({length:3},()=>h.request('/api/polls',input,owner)));
  assert.ok(replays.every(r=>r.status===200&&r.body.id===id));assert.equal(samples,beforeReplay);
  assert.equal((await h.request('/api/polls',{...input,requestId:randomUUID()},owner)).status,400);
  assert.deepEqual({...h.db.prepare('SELECT created,expires_at,request_hash FROM polls WHERE id=?').get(id)},receipt);
 }
 assert.equal(h.db.prepare('SELECT COUNT(*) n FROM polls').get().n,3);
});

test('isolated backup restores independent historical timestamps, typed receipts and persisted expiry',async t=>{
 let clock=now;const h=await fixture(t,()=>clock);await h.start();const owner=await ownerSession(h);
 const records=[];
 for(let i=0;i<inputs.length;i++){
  clock=now+i*1000;
  const input={...inputs[i],expiresAt:now+day,requestId:randomUUID()};
  const created=await h.request('/api/polls',input,owner);assert.equal(created.status,201);
  const id=created.body.id;clock+=500;
  const vote=await h.request('/api/poll/vote',{id,...votes[i]});assert.equal(vote.status,200);
  records.push({id,input,voter:vote.cookie});
 }
 const untimed=await h.request('/api/polls',{title:'Untimed',options:['A','B'],requestId:randomUUID()},owner);assert.equal(untimed.status,201);
 // Earlier installations used independent creation/deadline clocks; preserve
 // integer historical values even when the relation differs from new writes.
 h.db.prepare('UPDATE polls SET created=? WHERE id=?').run(-1,untimed.body.id);
 h.db.prepare('UPDATE polls SET created=? WHERE id=?').run(now+2*day,records[0].id);
 clock=now+day;
 for(const {id} of records)assert.equal((await h.request('/api/poll/vote',{id,choice:0})).body.code,'POLL_CLOSED');
 const before=snapshot(h.db);
 const expected=await Promise.all(records.map(async record=>({...record,view:(await h.request('/api/poll?id='+record.id,null,record.voter)).body})));
 await h.stop();const restored=join(h.root,'time-restore');await mkdir(restored);
 await promisify(execFile)(process.execPath,[backupScript,join(restored,'minute.sqlite')],{env:{...process.env,DATA_DIR:h.dir}});
 await copyFile(join(h.dir,'session-key'),join(restored,'session-key'));
 await h.start(restored);assert.deepEqual(snapshot(h.db),before);
 assert.equal(h.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 assert.deepEqual(h.db.prepare('PRAGMA foreign_key_check').all(),[]);
 for(const {id,input,voter,view} of expected){
  assert.deepEqual((await h.request('/api/poll?id='+id,null,voter)).body,view);
  assert.equal((await h.request('/api/poll?id='+id,null,owner)).body.isOwner,true);
  const replay=await h.request('/api/polls',input,owner);assert.equal(replay.status,200);assert.equal(replay.body.id,id);
 }
 assert.deepEqual({...h.db.prepare('SELECT created,expires_at FROM polls WHERE id=?').get(untimed.body.id)},{created:-1,expires_at:null});
 assert.equal((await h.request('/api/poll?id='+untimed.body.id)).body.closed,false);
 clock=now;
 assert.equal((await h.request('/api/poll?id='+records[0].id)).body.closed,true);
 assert.deepEqual(snapshot(h.db),before);
});

test('ballot storage guards reject cross-type writes; historic contamination never becomes a second vote',async t=>{
 const h=await fixture(t);await h.start();const owner=await ownerSession(h),voter=await ownerSession(h);
 const sid=voter.split('=')[1].split('.')[0],ids=[];
 for(const raw of inputs){
  const made=await h.request('/api/polls',{...raw,requestId:randomUUID(),hideResultsUntilClose:true},owner);
  assert.equal(made.status,201);ids.push(made.body.id);
 }
 const [single,multiple,meeting]=ids;
 const singleWrite=h.db.prepare("INSERT INTO votes(scope,target,voter,choice,created) VALUES('poll',?,?,?,?)");
 const multiWrite=h.db.prepare('INSERT INTO poll_multi_ballots(poll_id,voter,choices,created) VALUES(?,?,?,?)');
 assert.throws(()=>singleWrite.run(multiple,sid,'0',now),/invalid poll ballot storage/);
 assert.throws(()=>singleWrite.run(meeting,sid,'0',now),/invalid poll ballot storage/);
 assert.throws(()=>singleWrite.run('missing',sid,'0',now),/invalid poll ballot storage/);
 assert.throws(()=>multiWrite.run(single,sid,'[0]',now),/invalid poll ballot storage/);
 assert.throws(()=>multiWrite.run(meeting,sid,'[0]',now),/invalid poll ballot storage/);
 // Unrelated legacy vote scopes must remain outside the poll guard.
 h.db.prepare('INSERT INTO votes(scope,target,voter,choice,created) VALUES(?,?,?,?,?)').run('arena','other',sid,'',now);
 const good=await h.request('/api/poll/vote',{id:single,choice:1},voter);assert.equal(good.status,200);
 assert.throws(()=>h.db.prepare("UPDATE votes SET target=? WHERE scope='poll' AND target=? AND voter=?").run(multiple,single,sid),/invalid poll ballot storage/);
 const guards=h.db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'poll_ballot_%_v1' ORDER BY name").all().map(row=>row.name);
 assert.equal(guards.length,6);
 // Reproduce a file predating the guard, not a normal API write.
 for(const name of guards)h.db.exec('DROP TRIGGER '+name);
 singleWrite.run(multiple,sid,'0',now);
 multiWrite.run(meeting,sid,'[0]',now);
 const before=snapshot(h.db);
 await h.start();assert.deepEqual(snapshot(h.db),before);
 assert.equal(h.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'poll_ballot_%_v1'").get().n,6);
 for(const [id,payload] of [[multiple,{choices:[1]}],[meeting,{slot:1}]]){
  const hidden=await h.request('/api/poll?id='+id,null,owner);
  assert.equal(hidden.status,200);assert.equal(hidden.body.counts,null);
  assert.equal((await h.request('/api/poll?id='+id,null,voter)).status,500);
  assert.equal((await h.request('/api/poll/vote',{id,...payload},voter)).status,500);
  assert.equal((await h.request('/api/poll/close',{id},owner)).status,500);
 }
 assert.deepEqual(snapshot(h.db),before);
 assert.equal((await h.request('/api/poll/vote',{id:single,choice:0},voter)).body.code,'POLL_ALREADY_VOTED');
 assert.equal(h.db.prepare("SELECT COUNT(*) n FROM votes WHERE scope='arena'").get().n,1);
 assert.deepEqual(h.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('a damaged visible result rolls back a new ballot rather than committing a failed acknowledgement',async t=>{
 const h=await fixture(t);await h.start();const owner=await ownerSession(h),first=await ownerSession(h),second=await ownerSession(h);
 const created=await h.request('/api/polls',{title:'Visible multi',options,mode:'multiple'},owner);assert.equal(created.status,201);
 const id=created.body.id;
 assert.equal((await h.request('/api/poll/vote',{id,choices:[0,2]},first)).status,200);
 h.db.prepare('UPDATE poll_multi_ballots SET choices=? WHERE poll_id=?').run('[1,1]',id);
 const damaged=snapshot(h.db);
 const refused=await h.request('/api/poll/vote',{id,choices:[1]},second);
 assert.equal(refused.status,500);assert.deepEqual(Object.keys(refused.body),['error']);
 assert.deepEqual(snapshot(h.db),damaged);
 h.db.prepare('UPDATE poll_multi_ballots SET choices=? WHERE poll_id=?').run('[0,2]',id);
 const accepted=await h.request('/api/poll/vote',{id,choices:[1]},second);
 assert.equal(accepted.status,200);assert.equal(accepted.body.ballotCount,2);
 assert.deepEqual(accepted.body.counts,[{choice:'0',count:1},{choice:'1',count:1},{choice:'2',count:1}]);
});

test('competing choices use one session key; independent sessions and restored guards keep distinct ballots',async t=>{
 const h=await fixture(t);await h.start();const owner=await ownerSession(h),first=await ownerSession(h),second=await ownerSession(h),third=await ownerSession(h);
 const alternate=[{choice:0},{choices:[1]},{slot:0}],records=[];
 for(let i=0;i<inputs.length;i++){
  const made=await h.request('/api/polls',{...inputs[i],requestId:randomUUID()},owner);assert.equal(made.status,201);
  const id=made.body.id;
  const outcomes=await Promise.all([
   h.request('/api/poll/vote',{id,...votes[i]},first),
   h.request('/api/poll/vote',{id,...alternate[i]},first),
   h.request('/api/poll/vote',{id,...alternate[i]},second)
  ]);
  assert.deepEqual(outcomes.slice(0,2).map(r=>r.status).sort(),[200,409]);
  const winner=outcomes.slice(0,2).find(r=>r.status===200),loser=outcomes.slice(0,2).find(r=>r.status===409);
  assert.equal(loser.body.code,'POLL_ALREADY_VOTED');assert.equal(outcomes[2].status,200);
  const table=['votes','poll_multi_ballots','poll_meeting_votes'][i];
  const where=i===0?"scope='poll' AND target=?":'poll_id=?';
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM '+table+' WHERE '+where).get(id).n,2);
  // An unrelated insertion failure is not a duplicate and must not consume a key.
  h.db.exec('CREATE TEMP TRIGGER fixture_ballot_refusal BEFORE INSERT ON '+table+" BEGIN SELECT RAISE(ABORT,'fixture refusal'); END");
  try{
   const before=snapshot(h.db),failed=await h.request('/api/poll/vote',{id,...alternate[i]},third);
   assert.equal(failed.status,500);assert.deepEqual(Object.keys(failed.body),['error']);assert.deepEqual(snapshot(h.db),before);
  }finally{h.db.exec('DROP TRIGGER fixture_ballot_refusal');}
  const firstView=await h.request('/api/poll?id='+id,null,first),secondView=await h.request('/api/poll?id='+id,null,second);
  assert.deepEqual(firstView.body.choice,winner.body.choice);
  assert.deepEqual(secondView.body.choice,outcomes[2].body.choice);
  assert.deepEqual(firstView.body.counts,secondView.body.counts);
  assert.equal((await h.request('/api/poll?id='+id)).body.choice,null);
  records.push({id,i,firstView:firstView.body,secondView:secondView.body});
 }
 const original=snapshot(h.db),restored=join(h.root,'live-restore');await mkdir(restored);
 // The source is intentionally still running, with its WAL and the original key.
 await promisify(execFile)(process.execPath,[backupScript,join(restored,'minute.sqlite')],{env:{...process.env,DATA_DIR:h.dir}});
 await copyFile(join(h.dir,'session-key'),join(restored,'session-key'));
 await h.start(restored);assert.deepEqual(snapshot(h.db),original);
 assert.equal(h.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'poll_ballot_%_v1'").get().n,6);
 assert.deepEqual(h.db.prepare('PRAGMA foreign_key_check').all(),[]);
 for(const {id,i,firstView,secondView} of records){
  assert.deepEqual((await h.request('/api/poll?id='+id,null,first)).body,firstView);
  assert.deepEqual((await h.request('/api/poll?id='+id,null,second)).body,secondView);
  assert.equal((await h.request('/api/poll/vote',{id,...alternate[i]},first)).body.code,'POLL_ALREADY_VOTED');
  assert.equal((await h.request('/api/poll/vote',{id,...alternate[i]},third)).status,200);
 }
 await h.start();assert.deepEqual(snapshot(h.db),original,'restored writes must not modify source');
});
