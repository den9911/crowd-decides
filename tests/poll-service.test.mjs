import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createPollService,pollClosed} from '../server/poll-service.mjs';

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
