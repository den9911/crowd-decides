import { DatabaseSync, backup } from 'node:sqlite';
import { chmod, link, lstat, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sidecars=['-wal','-shm','-journal'];

async function requireAbsent(path){
  try{await lstat(path);}catch(error){if(error.code==='ENOENT')return;throw error;}
  throw Object.assign(new Error('Backup destination or SQLite sidecar exists'),{code:'EEXIST'});
}

/** A snapshot must never occupy a SQLite auxiliary filename, even if it is absent now. */
async function requireNewDestination(destination){
  if(sidecars.some(suffix=>destination.toLowerCase().endsWith(suffix)))throw new Error('Reserved SQLite sidecar destination');
  await requireAbsent(destination);
  for(const suffix of sidecars)await requireAbsent(destination+suffix);
}

/** Publish a complete standalone SQLite snapshot at a new path; never replace any existing file. */
export async function backupDatabase(source, output) {
  const destination=resolve(output),parent=dirname(destination);
  await requireNewDestination(destination);
  await mkdir(parent,{recursive:true});
  const staging=await mkdtemp(join(parent,'.sqlite-backup-'));
  try{
    const temporary=join(staging,'snapshot.sqlite');
    const db=new DatabaseSync(resolve(source),{readOnly:true});
    try{await backup(db,temporary);}finally{db.close();}
    await chmod(temporary,0o600);
    // Change only the isolated copy, not the live source. Publication is one file.
    const copy=new DatabaseSync(temporary);
    try{
      if(copy.prepare('PRAGMA journal_mode=DELETE').get().journal_mode!=='delete')throw new Error('Backup is not standalone');
      const rows=copy.prepare('PRAGMA quick_check(1)').all();
      if(rows.length!==1||rows[0].quick_check!=='ok')throw new Error('Backup integrity check failed');
    }finally{copy.close();}
    // Destination directory must be private and not used by other SQLite writers.
    // An exclusive hard link still arbitrates competing backup invocations.
    await requireNewDestination(destination);
    await link(temporary,destination);
    return destination;
  }finally{await rm(staging,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const output=process.argv[2];
  if(!output)throw new Error('Usage: node ops/backup.mjs /absolute/path/to/new-backup.sqlite');
  const source=resolve(process.env.DATA_DIR??'./data','minute.sqlite');
  try{console.log(`Backup complete: ${await backupDatabase(source,output)}`);}
  catch(error){
    if(error.code==='EEXIST')throw new Error('Backup destination or sidecar exists; choose a new path');
    throw error;
  }
}
