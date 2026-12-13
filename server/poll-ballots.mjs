import {checkedPollTime} from './poll-deadline.mjs';
import {storedPollChoice} from './poll-options.mjs';

// These are internal fixed SQL identifiers, never derived from user input.
const stores=[
  {mode:'single',table:'votes',where:"scope='poll' AND target=?",key:'target',columns:'scope,target',guard:"NEW.scope='poll' AND ",type:"p.vote_mode='single' AND p.poll_kind IS NULL",choice:'choice'},
  {mode:'multiple',table:'poll_multi_ballots',where:'poll_id=?',key:'poll_id',columns:'poll_id',guard:'',type:"p.vote_mode='multiple' AND p.poll_kind IS NULL",choice:'choices'},
  {mode:'meeting',table:'poll_meeting_votes',where:'poll_id=?',key:'poll_id',columns:'poll_id',guard:'',type:"p.vote_mode='single' AND p.poll_kind='meeting'",choice:'slot_index'}
];

/** Additive v1 storage guard. Existing rows are not scanned, repaired or deleted. */
export function installPollBallotGuards(db){
  for(const store of stores){
    const condition=store.guard+"NOT EXISTS(SELECT 1 FROM polls p WHERE p.id=NEW."+store.key+" AND "+store.type+")";
    for(const [suffix,event] of [['insert','INSERT'],['update','UPDATE OF '+store.columns]]){
      db.exec("CREATE TRIGGER IF NOT EXISTS poll_ballot_"+store.mode+"_"+suffix+"_v1 BEFORE "+event+" ON "+store.table+
        " WHEN "+condition+" BEGIN SELECT RAISE(ABORT,'invalid poll ballot storage'); END;");
    }
  }
}

/** Detect wrong-type historical ballots. Open hidden polls only inspect the caller. */
export function assertPollBallotStorage(db,id,mode,voter,visible=false){
  for(const store of stores){
    if(store.mode===mode)continue;
    const sql='SELECT 1 FROM '+store.table+' WHERE '+store.where+(visible?'':' AND voter=?')+' LIMIT 1';
    if(db.prepare(sql).get(...(visible?[id]:[id,voter])))throw new Error('Invalid stored poll ballot type');
  }
}

export function readOwnPollChoice(db,id,mode,voter,size,visible){
  assertPollBallotStorage(db,id,mode,voter,visible);
  const store=stores.find(item=>item.mode===mode);
  if(!store)throw new Error('Invalid poll ballot type');
  const row=db.prepare('SELECT '+store.choice+',created FROM '+store.table+' WHERE '+store.where+' AND voter=?').get(id,voter);
  if(row)checkedPollTime(row.created);
  return storedPollChoice(row,mode,size);
}

/** Only an actual conflict on the session's ballot key is a duplicate vote. */
export function insertPollBallot(db,id,mode,voter,choice,created){
  assertPollBallotStorage(db,id,mode,voter);
  checkedPollTime(created);
  let result;
  if(mode==='single'){
    result=db.prepare("INSERT INTO votes(scope,target,voter,choice,created) VALUES('poll',?,?,?,?) ON CONFLICT(scope,target,voter) DO NOTHING").run(id,voter,String(choice),created);
  }else if(mode==='multiple'){
    result=db.prepare('INSERT INTO poll_multi_ballots(poll_id,voter,choices,created) VALUES(?,?,?,?) ON CONFLICT(poll_id,voter) DO NOTHING').run(id,voter,JSON.stringify(choice),created);
  }else if(mode==='meeting'){
    result=db.prepare('INSERT INTO poll_meeting_votes(poll_id,voter,slot_index,created) VALUES(?,?,?,?) ON CONFLICT(poll_id,voter) DO NOTHING').run(id,voter,choice,created);
  }else throw new Error('Invalid poll ballot type');
  return result.changes!==0;
}
