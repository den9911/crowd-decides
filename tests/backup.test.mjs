import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm,writeFile,readFile,readdir,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {backupDatabase} from '../ops/backup.mjs';

async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'sqlite-publish-'));
  const source=join(root,'minute.sqlite');
  const db=new DatabaseSync(source);
  t.after(async()=>{db.close();await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE polls(id TEXT PRIMARY KEY, title TEXT NOT NULL); CREATE TABLE ballots(poll_id TEXT NOT NULL, voter TEXT NOT NULL, PRIMARY KEY(poll_id,voter));');
  db.prepare('INSERT INTO polls VALUES(?,?)').run('p','История / History');
  db.prepare('INSERT INTO ballots VALUES(?,?)').run('p','voter');
  return {root,source,db};
}

async function noStaging(root){
  assert.equal((await readdir(root)).some(name=>name.startsWith('.sqlite-backup-')),false);
}

test('online WAL backup publishes one consistent private snapshot without copying session key',async t=>{
  const {root,source,db}=await fixture(t);
  await writeFile(join(root,'session-key'),'private fixture only');
  const output=join(root,'backup.sqlite');
  db.exec("BEGIN IMMEDIATE; INSERT INTO polls VALUES('pending','not committed'); INSERT INTO ballots VALUES('pending','voter');");
  try{assert.equal(await backupDatabase(source,output),output);}finally{db.exec('ROLLBACK');}
  const copy=new DatabaseSync(output,{readOnly:true});
  try{
    assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(copy.prepare('SELECT * FROM polls ORDER BY id').all(),db.prepare('SELECT * FROM polls ORDER BY id').all());
    assert.deepEqual(copy.prepare('SELECT * FROM ballots ORDER BY poll_id').all(),db.prepare('SELECT * FROM ballots ORDER BY poll_id').all());
    assert.equal(copy.prepare("SELECT COUNT(*) n FROM polls WHERE id='pending'").get().n,0);
  }finally{copy.close();}
  db.exec("INSERT INTO polls VALUES('later','Later')");
  const snapshot=new DatabaseSync(output,{readOnly:true});
  try{assert.equal(snapshot.prepare('SELECT COUNT(*) n FROM polls').get().n,1);}finally{snapshot.close();}
  if(process.platform!=='win32')assert.equal((await stat(output)).mode&0o777,0o600);
  assert.equal(await readFile(join(root,'session-key'),'utf8'),'private fixture only');
  await noStaging(root);
});

test('existing destination and live source cannot be replaced; simultaneous backups have one winner',async t=>{
  const {root,source,db}=await fixture(t);
  const existing=join(root,'existing.sqlite');await writeFile(existing,'previous backup');
  await assert.rejects(backupDatabase(source,existing),{code:'EEXIST'});
  assert.equal(await readFile(existing,'utf8'),'previous backup');
  await assert.rejects(backupDatabase(source,source),{code:'EEXIST'});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM polls').get().n,1);
  const output=join(root,'race.sqlite');
  const outcomes=await Promise.allSettled([backupDatabase(source,output),backupDatabase(source,output)]);
  assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(outcomes.find(result=>result.status==='rejected').reason.code,'EEXIST');
  const copy=new DatabaseSync(output,{readOnly:true});
  try{assert.equal(copy.prepare('SELECT COUNT(*) n FROM ballots').get().n,1);}finally{copy.close();}
  await noStaging(root);
});

test('missing or malformed source leaves no published backup and cleans staging',async t=>{
  const {root}=await fixture(t);
  const invalid=join(root,'invalid.sqlite');await writeFile(invalid,'not a database');
  for(const source of [join(root,'missing.sqlite'),invalid]){
    const output=join(root,'failed.sqlite');
    await assert.rejects(backupDatabase(source,output));
    await assert.rejects(stat(output),{code:'ENOENT'});
    await noStaging(root);
  }
  assert.equal(await readFile(invalid,'utf8'),'not a database');
});
