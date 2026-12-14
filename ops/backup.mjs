import { DatabaseSync, backup } from 'node:sqlite';
import { chmod, link, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Publish a complete SQLite snapshot at a new path; never replace any existing file. */
export async function backupDatabase(source, output) {
  const destination=resolve(output),parent=dirname(destination);
  await mkdir(parent,{recursive:true});
  const staging=await mkdtemp(join(parent,'.sqlite-backup-'));
  try{
    const temporary=join(staging,'snapshot.sqlite');
    const db=new DatabaseSync(resolve(source),{readOnly:true});
    try{await backup(db,temporary);}finally{db.close();}
    await chmod(temporary,0o600);
    const copy=new DatabaseSync(temporary,{readOnly:true});
    try{
      const rows=copy.prepare('PRAGMA quick_check(1)').all();
      if(rows.length!==1||rows[0].quick_check!=='ok')throw new Error('Backup integrity check failed');
    }finally{copy.close();}
    // Same-directory staging and an exclusive hard link prevent both partial
    // publication and replacement, including a symlink or the live database.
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
    if(error.code==='EEXIST')throw new Error('Backup destination exists; choose a new path');
    throw error;
  }
}
