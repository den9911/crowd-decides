import {checkedPollTime,validateStoredPollTimes,deadlineReached} from './poll-deadline.mjs';
import {storedPollType} from './poll-type.mjs';
import {readStoredPollOptions,checkedPollCounts,readStoredMultiCounts} from './poll-options.mjs';
import {readOwnPollChoice} from './poll-ballots.mjs';
import {HttpError,text} from './validation.mjs';
import {isPollOwner,requirePollOwner} from './poll-ownership.mjs';

export function pollClosed(poll,now) {
  return !!poll.closed||deadlineReached(poll.expires_at,now);
}

/**
 * Poll read model. The caller supplies the authorized session and owns the
 * transaction, database lifetime and checked clock. No writes or HTTP I/O.
 * @param {{db: import('node:sqlite').DatabaseSync, now: () => number}} deps
 * @returns {{readPoll: Function, readOwnedPoll: Function, pollResult: Function}}
 */
export function createPollService({db,now:pollNow}) {
  /** @param {string} id @throws {HttpError} invalid or unknown poll */
  function loadPollRow(id) {
    text(id,50);
    const poll=db.prepare('SELECT id,title,options,owner,created,closed,expires_at,hide_results_until_close,vote_mode,poll_kind FROM polls WHERE id=?').get(id);
    if (!poll) throw new HttpError(404,'Опрос не найден.');
    return poll;
  }
  function hydratePoll(poll) {
    validateStoredPollTimes(poll);
    const mode=storedPollType(poll);
    return {...poll,mode,...readStoredPollOptions(db,poll,mode)};
  }
  function readPoll(id) { return hydratePoll(loadPollRow(id)); }
  /** Gate privileged close before decoding any stored poll details. */
  function readOwnedPoll(id,sid) {
    const poll=loadPollRow(id);
    requirePollOwner(poll.owner,sid);
    return hydratePoll(poll);
  }
  /**
   * Return the existing public poll DTO. Hidden results never read aggregates.
   * A transaction can pass its captured clock sample to avoid a second read.
   * @param {string} id @param {string} sid @param {number} [now]
   */
  function pollResult(id,sid,now=pollNow()) {
    checkedPollTime(now);
    const poll=readPoll(id);
    const closed=pollClosed(poll,now),resultsVisible=closed||!poll.hide_results_until_close;
    const meeting=poll.mode==='meeting',multiple=poll.mode==='multiple';
    // Meeting instants are typed UTC data, not strings masquerading as options.
    const {options,slots}=poll,size=(meeting?slots:options).length;
    const choice=readOwnPollChoice(db,id,poll.mode,sid,size,resultsVisible);
    // No aggregate read while hidden for any role or poll type.
    const counts=!resultsVisible?null:meeting?
      db.prepare('SELECT CAST(slot_index AS TEXT) AS choice, COUNT(*) AS count FROM poll_meeting_votes WHERE poll_id=? GROUP BY slot_index ORDER BY slot_index').all(id):
      multiple?readStoredMultiCounts(db,id,size):
      db.prepare('SELECT choice,COUNT(*) AS count FROM votes WHERE scope=? AND target=? GROUP BY choice').all('poll',id);
    const result={id:poll.id,title:poll.title,options,counts:checkedPollCounts(counts,size),resultsVisible,
      choice,
      closed,isOwner:isPollOwner(poll.owner,sid),expiresAt:poll.expires_at,serverNow:now};
    if(multiple){
      result.mode='multiple';
      result.ballotCount=resultsVisible?db.prepare('SELECT COUNT(*) AS n FROM poll_multi_ballots WHERE poll_id=?').get(id).n:null;
    }
    if(meeting){result.mode='meeting';result.slots=slots;}
    return result;
  }
  return {readPoll,readOwnedPoll,pollResult};
}
