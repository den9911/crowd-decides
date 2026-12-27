import {randomUUID} from 'node:crypto';
import {transaction} from './store.mjs';
import {checkedPollTime,validateStoredPollTimes,validateNewDeadline,creationFingerprint,validateMeetingSlots,meetingFingerprint} from './poll-deadline.mjs';
import {storedPollType} from './poll-type.mjs';
import {readStoredPollOptions} from './poll-options.mjs';
import {requirePollOwner} from './poll-ownership.mjs';
import {HttpError} from './validation.mjs';

function requireInsert({changes}) {
  if(changes!==1)throw new Error('Incomplete poll publication');
}

/**
 * Publish a validated draft or replay its receipt in one writer transaction.
 * Sample and validate the injected UTC clock only for a new publication.
 * @param {{db:import('node:sqlite').DatabaseSync,pollNow:()=>number,beforeInsert:()=>void}} deps
 * @param {{sid:string,title:string,choices:string[],mode:string,slots:number[]|null,requestId:string|null,expiresAt:number|null,hideResults?:boolean}} draft
 * @returns {{id:string,replayed:boolean}}
 * @throws {HttpError} ownership, conflict, deadline or rate limit refusal
 */
export function publishPoll({db,pollNow,beforeInsert},{sid,title,choices,mode,slots,requestId,expiresAt,hideResults}) {
  const meeting=mode==='meeting';
  const hash=meeting?meetingFingerprint(title,slots,expiresAt,hideResults):creationFingerprint(title,choices,expiresAt,hideResults,mode);
  return transaction(db,()=>{
    const previous=requestId===null?null:db.prepare('SELECT id,owner,request_hash,vote_mode,poll_kind,title,options,created,expires_at,hide_results_until_close FROM polls WHERE request_id=?').get(requestId);
    if(previous){
      requirePollOwner(previous.owner,sid);
      if(previous.request_hash!==hash){const error=new HttpError(409,'Этот идентификатор уже использован для другого опроса. Повторите исходный запрос.');error.code='POLL_REQUEST_CONFLICT';throw error;}
      if(storedPollType(previous)!==mode)throw new Error('Stored poll type differs from creation receipt');
      validateStoredPollTimes(previous);
      const saved=readStoredPollOptions(db,previous,mode);
      const storedHash=meeting?meetingFingerprint(previous.title,saved.slots,previous.expires_at,previous.hide_results_until_close):
        creationFingerprint(previous.title,saved.options,previous.expires_at,previous.hide_results_until_close,mode);
      if(storedHash!==previous.request_hash)throw new Error('Stored poll identity differs from creation receipt');
      return {id:previous.id,replayed:true};
    }
    const now=checkedPollTime(pollNow());
    validateNewDeadline(expiresAt,now);
    if(meeting)validateMeetingSlots(slots,expiresAt,now);
    beforeInsert();
    const id=randomUUID();
    requireInsert(db.prepare('INSERT INTO polls(id,title,options,owner,created,request_id,request_hash,expires_at,hide_results_until_close,vote_mode,poll_kind) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,title,JSON.stringify(choices),sid,now,requestId,requestId===null?null:hash,expiresAt,hideResults?1:0,meeting?'single':mode,meeting?'meeting':null));
    if(meeting){
      const insert=db.prepare('INSERT INTO poll_meeting_slots(poll_id,position,starts_at) VALUES(?,?,?)');
      slots.forEach((instant,index)=>requireInsert(insert.run(id,index,instant)));
    }
    return {id,replayed:false};
  });
}
