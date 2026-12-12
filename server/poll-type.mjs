/** Decode the additive SQLite discriminator without inventing a second type source. */
export function storedPollType(row) {
  if(row.poll_kind===null&&(row.vote_mode==='single'||row.vote_mode==='multiple'))return row.vote_mode;
  if(row.poll_kind==='meeting'&&row.vote_mode==='single')return 'meeting';
  throw new Error('Invalid stored poll type');
}

/** v1: reject contradictory new type pairs; never rewrite existing polls. */
export function installPollTypeGuard(db) {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS polls_type_pair_insert_v1 BEFORE INSERT ON polls
      WHEN NEW.poll_kind='meeting' AND NEW.vote_mode<>'single'
      BEGIN SELECT RAISE(ABORT,'invalid poll type pair'); END;
    CREATE TRIGGER IF NOT EXISTS polls_type_pair_update_v1 BEFORE UPDATE OF vote_mode,poll_kind ON polls
      WHEN NEW.poll_kind='meeting' AND NEW.vote_mode<>'single'
      BEGIN SELECT RAISE(ABORT,'invalid poll type pair'); END;
  `);
}
