import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/index.mjs';
import {createPollService,pollClosed} from '../server/poll-service.mjs';
import {isPollOwner,requirePollOwner} from '../server/poll-ownership.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(`CREATE TABLE polls(id TEXT PRIMARY KEY,title TEXT,options TEXT,owner TEXT,created INTEGER,closed INTEGER,expires_at INTEGER,hide_results_until_close INTEGER,vote_mode TEXT,poll_kind TEXT);
    CREATE TABLE votes(scope TEXT,target TEXT,voter TEXT,choice TEXT,created INTEGER,PRIMARY KEY(scope,target,voter));
    CREATE TABLE poll_multi_ballots(poll_id TEXT,voter TEXT,choices TEXT,created INTEGER,PRIMARY KEY(poll_id,voter));
    CREATE TABLE poll_meeting_votes(poll_id TEXT,voter TEXT,slot_index INTEGER,created INTEGER,PRIMARY KEY(poll_id,voter));
    INSERT INTO polls VALUES('p','Hidden','["A","B"]','owner',1,0,10,1,'multiple',NULL);
    INSERT INTO poll_multi_ballots VALUES('p','v','[0,1]',2);`);
  const queries=[];let samples=0;
  const service=createPollService({db:{prepare(sql){queries.push(sql);return db.prepare(sql);}},now:()=>{samples++;return 9;}});
  return {db,queries,service,get samples(){return samples;}};
}

test('poll service hidden results read only caller ballot; explicit transaction sample reveals authoritative counts without resampling',t=>{
  const h=fixture(t);
  for(const sid of ['owner','v','guest']){
    h.queries.length=0;
    const result=h.service.pollResult('p',sid);
    assert.deepEqual(result,{id:'p',title:'Hidden',options:['A','B'],counts:null,resultsVisible:false,choice:sid==='v'?[0,1]:null,closed:false,isOwner:sid==='owner',expiresAt:10,serverNow:9,mode:'multiple',ballotCount:null});
    assert.equal(h.queries.length,4);
    assert.ok(h.queries.slice(1).every(sql=>sql.includes('voter=?')));
    assert.ok(h.queries.every(sql=>!/(COUNT\(|GROUP BY|json_each)/i.test(sql)));
  }
  assert.equal(h.samples,3);
  h.queries.length=0;
  h.db.exec('BEGIN IMMEDIATE');
  try{
    const result=h.service.pollResult('p','v',10);
    assert.equal(result.closed,true);assert.equal(result.resultsVisible,true);
    assert.deepEqual(result.counts.map(row=>({...row})),[{choice:'0',count:1},{choice:'1',count:1}]);
    assert.deepEqual(result.choice,[0,1]);assert.equal(result.ballotCount,1);
    assert.equal(result.serverNow,10);assert.equal(h.samples,3);
    assert.ok(h.queries.some(sql=>sql.includes('GROUP BY')));
    assert.equal(h.db.prepare('SELECT closed FROM polls').get().closed,0);
  }finally{h.db.exec('ROLLBACK');}
  assert.equal(pollClosed({closed:1,expires_at:10},0),true);
  assert.equal(pollClosed({closed:0,expires_at:null},10),false);
});

test('poll service preserves validation errors and fails closed on damaged stored data',t=>{
  const h=fixture(t);
  assert.throws(()=>h.service.readPoll(''),{status:400});
  assert.throws(()=>h.service.readPoll('missing'),{status:404});
  h.db.exec("UPDATE poll_multi_ballots SET choices='[1,1]' WHERE poll_id='p'");
  assert.equal(h.service.pollResult('p','guest').counts,null);
  assert.throws(()=>h.service.pollResult('p','v'),/Invalid stored poll option identity/);
  assert.throws(()=>h.service.pollResult('p','guest',10),/Invalid stored poll option identity/);
  assert.equal(h.db.prepare('SELECT choices FROM poll_multi_ballots').get().choices,'[1,1]');
});

test('single and meeting read models retain legacy wire shapes and bounded SQL at the deadline',t=>{
  const h=fixture(t);
  h.db.exec(`CREATE TABLE poll_meeting_slots(poll_id TEXT,position INTEGER,starts_at INTEGER,PRIMARY KEY(poll_id,position));
    INSERT INTO polls VALUES('s','Single','["A","B"]','owner',1,0,10,1,'single',NULL);
    INSERT INTO polls VALUES('m','Meeting','[]','owner',1,0,10,1,'single','meeting');
    INSERT INTO poll_meeting_slots VALUES('m',0,20),('m',1,30);
    INSERT INTO votes VALUES('poll','s','v','1',2);
    INSERT INTO poll_meeting_votes VALUES('m','v',1,2);`);
  for(const [id,title,options,extra,hiddenQueries] of [
    ['s','Single',['A','B'],{},4],
    ['m','Meeting',[],{mode:'meeting',slots:[20,30]},5]
  ]){
    h.queries.length=0;
    const base={id,title,options,choice:'1',isOwner:false,expiresAt:10,...extra};
    assert.deepEqual(h.service.pollResult(id,'v'),{...base,counts:null,resultsVisible:false,closed:false,serverNow:9});
    assert.equal(h.queries.length,hiddenQueries);
    assert.ok(h.queries.every(sql=>!/(COUNT\(|GROUP BY|json_each)/i.test(sql)));
    assert.equal(h.queries.filter(sql=>sql.includes('voter=?')).length,3);
    h.queries.length=0;
    const closed=h.service.pollResult(id,'v',10);
    assert.deepEqual({...closed,counts:closed.counts.map(row=>({...row}))},{...base,counts:[{choice:'1',count:1}],resultsVisible:true,closed:true,serverNow:10});
    assert.equal(h.queries.length,hiddenQueries+1);
  }
  assert.equal(h.samples,2);
});

test('invalid explicit or injected clock samples fail before SQL or disclosure',t=>{
  const h=fixture(t);
  for(const now of [NaN,Infinity,10.5,'10',null,8_640_000_000_000_001]){
    assert.throws(()=>h.service.pollResult('p','guest',now),/Invalid poll timestamp/);
  }
  const service=createPollService({db:{prepare(){assert.fail('invalid clock must not query');}},now:()=>NaN});
  assert.throws(()=>service.pollResult('p','guest'),/Invalid poll timestamp/);
  assert.equal(h.queries.length,0);
  assert.equal(h.samples,0);
});

test('read failure does not roll back or close the caller-owned SQLite transaction',t=>{
  const h=fixture(t);
  h.db.exec('BEGIN IMMEDIATE');
  try{
    h.db.exec("UPDATE polls SET title='Pending' WHERE id='p'");
    assert.equal(h.service.pollResult('p','guest',9).title,'Pending');
    h.db.exec("UPDATE poll_multi_ballots SET choices='[1,1]' WHERE poll_id='p'");
    assert.throws(()=>h.service.pollResult('p','v',9),/Invalid stored poll option identity/);
    assert.equal(h.db.prepare('SELECT title FROM polls').get().title,'Pending');
    h.db.exec("UPDATE polls SET title='Still usable' WHERE id='p'");
    assert.equal(h.service.pollResult('p','guest',9).title,'Still usable');
  }finally{h.db.exec('ROLLBACK');}
  assert.equal(h.service.pollResult('p','v',9).title,'Hidden');
  assert.deepEqual(h.service.pollResult('p','v',9).choice,[0,1]);
});

test('visible multiple projection preserves sparse counts and manual closure with bounded SQL',t=>{
  const h=fixture(t);
  h.db.exec(`UPDATE polls SET options='["A","B","C"]',expires_at=NULL WHERE id='p';
    INSERT INTO poll_multi_ballots VALUES('p','other','[1]',3);`);
  const hidden=h.service.pollResult('p','guest',9);
  assert.equal(hidden.counts,null);
  assert.equal(hidden.ballotCount,null);
  assert.equal(h.queries.length,4);
  h.queries.length=0;
  h.db.exec("UPDATE polls SET closed=1 WHERE id='p'");
  const visible=h.service.pollResult('p','guest',9);
  assert.deepEqual({...visible,counts:visible.counts.map(row=>({...row}))},{
    id:'p',title:'Hidden',options:['A','B','C'],counts:[{choice:'0',count:1},{choice:'1',count:2}],
    resultsVisible:true,choice:null,closed:true,isOwner:false,expiresAt:null,serverNow:9,mode:'multiple',ballotCount:2
  });
  assert.equal(h.queries.length,7);
  assert.equal(h.samples,0);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM poll_multi_ballots').get().n,2);
});

test('HTTP server shutdown closes the service connection and a fresh app reads the legacy poll unchanged',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'poll-service-lifecycle-'));
  const filename=join(dataDir,'minute.sqlite');
  const legacy=new DatabaseSync(filename);
  try{
    legacy.exec(`CREATE TABLE polls(id TEXT PRIMARY KEY,title TEXT NOT NULL,options TEXT NOT NULL,owner TEXT NOT NULL,created INTEGER NOT NULL);
      INSERT INTO polls VALUES('legacy','Old poll','["A","B"]','owner',1);`);
  }finally{legacy.close();}
  let app;
  async function stop(){
    if(!app)return;
    const {server,db}=app;
    await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    app=null;
    assert.throws(()=>db.prepare('SELECT 1'),/database is not open/i);
  }
  t.after(async()=>{try{await stop();}finally{await rm(dataDir,{recursive:true,force:true});}});
  async function read(){
    app=await createApp({dataDir,secret:'legacy-fixture-key-not-for-production',appId:'decide',disableRateLimit:true,pollNow:()=>9});
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
    const reply=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/poll?id=legacy');
    assert.equal(reply.status,200);
    return reply.json();
  }
  const expected={id:'legacy',title:'Old poll',options:['A','B'],counts:[],resultsVisible:true,choice:null,closed:false,isOwner:false,expiresAt:null,serverNow:9};
  assert.deepEqual(await read(),expected);
  await stop();
  assert.deepEqual(await read(),expected);
});

test('privileged read checks verified ownership before decoding damaged poll data',t=>{
  const h=fixture(t);
  for(const sid of [undefined,null,'','guest','OWNER']){
    assert.equal(isPollOwner('owner',sid),false);
    assert.throws(()=>requirePollOwner('owner',sid),{status:403,code:'OWNER_SESSION_REQUIRED'});
  }
  assert.equal(isPollOwner(undefined,undefined),false);
  assert.equal(isPollOwner('owner','owner'),true);
  assert.doesNotThrow(()=>requirePollOwner('owner','owner'));
  assert.equal(h.service.readOwnedPoll('p','owner').id,'p');
  h.db.exec("UPDATE polls SET options='not-json' WHERE id='p'");
  h.queries.length=0;
  assert.throws(()=>h.service.readOwnedPoll('p','guest'),{status:403,code:'OWNER_SESSION_REQUIRED'});
  assert.equal(h.queries.length,1);
  assert.equal(h.samples,0);
  assert.throws(()=>h.service.readOwnedPoll('p','owner'),SyntaxError);
  assert.throws(()=>h.service.readOwnedPoll('missing','guest'),{status:404});
  assert.equal(h.db.prepare('SELECT options FROM polls').get().options,'not-json');
});

test('validated poll state excludes stored owner and internal columns even for the owner',t=>{
  const h=fixture(t);
  const expected={id:'p',title:'Hidden',options:['A','B'],slots:null,mode:'multiple',
    closed:0,expires_at:10,hide_results_until_close:1};
  assert.deepEqual(h.service.readPoll('p'),expected);
  assert.deepEqual(h.service.readOwnedPoll('p','owner'),expected);
  assert.equal(h.queries.length,2);
  assert.equal(h.samples,0);
  assert.throws(()=>h.service.readOwnedPoll('p','guest'),{status:403,code:'OWNER_SESSION_REQUIRED'});
  assert.equal(h.service.pollResult('p','owner',9).isOwner,true);
  assert.equal(h.service.pollResult('p','guest',9).isOwner,false);
  assert.equal(h.samples,0);
  assert.equal(h.db.prepare('SELECT owner FROM polls WHERE id=?').get('p').owner,'owner');
});
