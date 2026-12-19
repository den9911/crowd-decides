import {HttpError} from './validation.mjs';

/** Compare only persisted owner identity with the caller's verified session ID. */
export function isPollOwner(owner,sid) {
  return typeof sid==='string'&&sid.length>0&&owner===sid;
}

/** Never disclose stored identity or poll data in a refusal. */
export function requirePollOwner(owner,sid) {
  if(isPollOwner(owner,sid))return;
  const error=new HttpError(403,'Только исходная сессия создателя может управлять опросом.');
  error.code='OWNER_SESSION_REQUIRED';throw error;
}
