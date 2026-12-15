import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm,writeFile,readFile,copyFile,readdir,link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {backupDatabase} from '../ops/backup.mjs';
import {verifyPollRestore} from '../ops/verify-poll-restore.mjs';

async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'poll-restore-check-'));
  const source=join(root,'minute.sqlite');
  const db=new DatabaseSync(source);
  t.after(async()=>{db.close();await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE polls(id TEXT PRIMARY KEY,title TEXT,options TEXT,owner TEXT,created INTEGER,request_id TEXT,request_hash TEXT,expires_at INTEGER,hide_results_until_close INTEGER,vote_mode TEXT,poll_kind TEXT,closed INTEGER);
    CREATE TABLE votes(scope TEXT,target TEXT,voter TEXT,choice TEXT,created INTEGER,PRIMARY KEY(scope,target,voter));
    CREATE TABLE poll_multi_ballots(poll_id TEXT,voter TEXT,choices TEXT,created INTEGER,PRIMARY KEY(poll_id,voter));
    CREATE TABLE poll_meeting_slots(poll_id TEXT,position INTEGER,starts_at INTEGER,PRIMARY KEY(poll_id,position));
    CREATE TABLE poll_meeting_votes(poll_id TEXT,voter TEXT,slot_index INTEGER,created INTEGER,PRIMARY KEY(poll_id,voter));
    INSERT INTO polls VALUES('s','История','["A","B"]','owner',-1,NULL,NULL,NULL,0,'single',NULL,0),('m','Multiple','["A","B"]','owner',1,'receipt','hash',NULL,1,'multiple',NULL,0),('t','Meeting','[]','owner',2,NULL,NULL,3,0,'single','meeting',0);
    INSERT INTO votes VALUES('poll','s','v','1',2);
    INSERT INTO poll_multi_ballots VALUES('m','v','[0,1]',2);
    INSERT INTO poll_meeting_slots VALUES('t',0,4),('t',1,5);
    INSERT INTO poll_meeting_votes VALUES('t','v',0,2);`);
  return {root,source,db};
}

test('backup rejects reserved sidecar paths and existing companion files without changing them',async t=>{
  const {root,source,db}=await fixture(t);
  for(const suffix of ['-wal','-shm','-journal','-WAL']){
    await assert.rejects(backupDatabase(source,source+suffix),/Reserved SQLite sidecar/);
    const target=join(root,'new'+suffix);
    await assert.rejects(backupDatabase(source,target),/Reserved SQLite sidecar/);
  }
  const target=join(root,'new.sqlite');
  for(const suffix of ['-wal','-shm','-journal']){
    await writeFile(target+suffix,'do not replace');
    await assert.rejects(backupDatabase(source,target),{code:'EEXIST'});
    assert.equal(await readFile(target+suffix,'utf8'),'do not replace');
    await rm(target+suffix);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM polls').get().n,3);
  assert.equal((await readdir(root)).some(name=>name.startsWith('.sqlite-backup-')),false);
});

test('standalone restore verification compares typed rows, receipts and historical values without changing files',async t=>{
  const {root,source,db}=await fixture(t);
  const reference=join(root,'reference.sqlite'),restored=join(root,'restored.sqlite');
  await backupDatabase(source,reference);
  await copyFile(reference,restored);
  const original=await readFile(reference),copy=await readFile(restored);
  db.exec("UPDATE polls SET title='later' WHERE id='s'");
  const counts=await verifyPollRestore(reference,restored);
  assert.deepEqual(counts,{polls:3,votes:1,poll_multi_ballots:1,poll_meeting_slots:2,poll_meeting_votes:1});
  assert.deepEqual(await readFile(reference),original);assert.deepEqual(await readFile(restored),copy);
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
  const alias=join(root,'alias.sqlite');await link(reference,alias);
  await assert.rejects(verifyPollRestore(reference,alias),/independent/);
  await writeFile(restored+'-wal','stale');
  await assert.rejects(verifyPollRestore(reference,restored),/sidecar/);
  await rm(restored+'-wal');
  for(const [sql,table] of [["UPDATE polls SET request_hash='other' WHERE id='m'",'polls'],["UPDATE votes SET choice='0'",'votes'],["UPDATE poll_multi_ballots SET choices='[1]'",'poll_multi_ballots'],["UPDATE poll_meeting_slots SET starts_at=6 WHERE position=1",'poll_meeting_slots'],["UPDATE poll_meeting_votes SET slot_index=1",'poll_meeting_votes']]){
    await copyFile(reference,restored);
    const edit=new DatabaseSync(restored);try{edit.exec(sql);}finally{edit.close();}
    const changed=await readFile(restored);
    await assert.rejects(verifyPollRestore(reference,restored),new RegExp('mismatch: '+table));
    assert.deepEqual(await readFile(restored),changed);
    assert.deepEqual(await readFile(reference),original);
  }
});
