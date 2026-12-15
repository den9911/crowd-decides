import { DatabaseSync } from 'node:sqlite';
import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const queries={
  polls:'SELECT * FROM polls ORDER BY id',
  votes:"SELECT * FROM votes WHERE scope='poll' ORDER BY target,voter",
  poll_multi_ballots:'SELECT * FROM poll_multi_ballots ORDER BY poll_id,voter',
  poll_meeting_slots:'SELECT * FROM poll_meeting_slots ORDER BY poll_id,position',
  poll_meeting_votes:'SELECT * FROM poll_meeting_votes ORDER BY poll_id,voter'
};

async function standalone(path){
  const info=await lstat(path);
  if(!info.isFile())throw new Error('Expected a regular standalone SQLite file');
  for(const suffix of ['-wal','-shm','-journal']){
    try{await lstat(path+suffix);}catch(error){if(error.code==='ENOENT')continue;throw error;}
    throw new Error('SQLite sidecar present; use an offline snapshot');
  }
  return info;
}

function check(db){
  if(db.prepare('PRAGMA journal_mode').get().journal_mode!=='delete')throw new Error('Expected a standalone DELETE-mode snapshot');
  if(db.prepare('PRAGMA integrity_check(1)').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())throw new Error('SQLite integrity check failed');
  // Refuse a pre-migration schema rather than silently compare only the old fields.
  db.prepare('SELECT request_id,request_hash,expires_at,hide_results_until_close,vote_mode,poll_kind,closed FROM polls LIMIT 0');
}

/** Compare two independent offline copies of the same captured poll state; memory is bounded by one row per iterator. */
export async function verifyPollRestore(reference, restored){
  const left=resolve(reference),right=resolve(restored);
  const a=await standalone(left),b=await standalone(right);
  if(left===right||(a.dev===b.dev&&a.ino===b.ino))throw new Error('Reference and restored files must be independent');
  const source=new DatabaseSync(left,{readOnly:true});
  try{
    const target=new DatabaseSync(right,{readOnly:true});
    try{
      source.exec('BEGIN');target.exec('BEGIN');
      check(source);check(target);
      const counts={};
      for(const [table,sql] of Object.entries(queries)){
        const x=source.prepare(sql),y=target.prepare(sql);
        x.setReadBigInts(true);y.setReadBigInts(true);
        const i=x.iterate(),j=y.iterate();
        let count=0;
        try{
          for(;;){
            const first=i.next(),second=j.next();
            if(first.done!==second.done||!isDeepStrictEqual(first.value,second.value))throw new Error('Poll restore mismatch: '+table);
            if(first.done)break;
            count++;
          }
        }finally{i.return();j.return();}
        counts[table]=count;
      }
      return counts;
    }finally{target.close();}
  }finally{source.close();}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [reference,restored]=process.argv.slice(2);
  if(!reference||!restored)throw new Error('Usage: node ops/verify-poll-restore.mjs reference.sqlite restored.sqlite');
  try{console.log(JSON.stringify(await verifyPollRestore(reference,restored)));}
  catch{console.error('Restore verification failed; do not switch service.');process.exitCode=1;}
}
