import { DatabaseSync } from 'node:sqlite';
import { seedMemes } from './content.mjs';
import {installPollTypeGuard} from './poll-type.mjs';
import {installPollBallotGuards} from './poll-ballots.mjs';

export function openStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '',
      day TEXT NOT NULL DEFAULT '', owner TEXT NOT NULL, status TEXT NOT NULL,
      votes INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL,
      image BLOB, mime TEXT, bytes INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS posts_feed ON posts(kind,status,created DESC);
    CREATE INDEX IF NOT EXISTS posts_day ON posts(day,kind,status,votes DESC);
    CREATE TABLE IF NOT EXISTS votes (
      scope TEXT NOT NULL, target TEXT NOT NULL, voter TEXT NOT NULL,
      choice TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL,
      PRIMARY KEY(scope,target,voter)
    );
    CREATE TABLE IF NOT EXISTS polls (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, options TEXT NOT NULL,
      owner TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      pixels TEXT NOT NULL, updated INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS games (
      day TEXT NOT NULL, player TEXT NOT NULL, started INTEGER NOT NULL,
      finished INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(day,player)
    );
    CREATE TABLE IF NOT EXISTS reports (
      post TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      reporter TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(post,reporter)
    );
    CREATE TABLE IF NOT EXISTS uploads_usage (
      id INTEGER PRIMARY KEY CHECK(id=1), bytes INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO uploads_usage(id,bytes) SELECT 1,COALESCE(SUM(bytes),0) FROM posts;
    CREATE TRIGGER IF NOT EXISTS posts_insert_usage AFTER INSERT ON posts BEGIN
      UPDATE uploads_usage SET bytes=bytes+NEW.bytes WHERE id=1;
    END;
    CREATE TRIGGER IF NOT EXISTS posts_delete_usage AFTER DELETE ON posts BEGIN
      UPDATE uploads_usage SET bytes=bytes-OLD.bytes WHERE id=1;
    END;
  `);
  // Preserve existing polls when adding the close state.
  if (!db.prepare('PRAGMA table_info(polls)').all().some(column => column.name === 'closed')) db.exec('ALTER TABLE polls ADD COLUMN closed INTEGER NOT NULL DEFAULT 0');
  const columns=db.prepare('PRAGMA table_info(polls)').all().map(column=>column.name);
  if(!columns.includes('request_id'))db.exec('ALTER TABLE polls ADD COLUMN request_id TEXT');
  if(!columns.includes('request_hash'))db.exec('ALTER TABLE polls ADD COLUMN request_hash TEXT');
  if(!columns.includes('expires_at'))db.exec("ALTER TABLE polls ADD COLUMN expires_at INTEGER CHECK(expires_at IS NULL OR (typeof(expires_at)='integer' AND expires_at>0 AND expires_at<=8640000000000000))");
  if(!columns.includes('hide_results_until_close'))db.exec("ALTER TABLE polls ADD COLUMN hide_results_until_close INTEGER NOT NULL DEFAULT 0 CHECK(hide_results_until_close IN (0,1))");
  // Multiple-choice ballots live outside legacy votes: one immutable selection set per voter.
  if(!columns.includes('vote_mode'))db.exec("ALTER TABLE polls ADD COLUMN vote_mode TEXT NOT NULL DEFAULT 'single' CHECK(vote_mode IN ('single','multiple'))");
  db.exec(`CREATE TABLE IF NOT EXISTS poll_multi_ballots (
    poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
    voter TEXT NOT NULL, choices TEXT NOT NULL, created INTEGER NOT NULL,
    PRIMARY KEY(poll_id,voter)
  );`);
  // A separate type avoids rebuilding the earlier checked vote_mode column.
  if(!columns.includes('poll_kind'))db.exec("ALTER TABLE polls ADD COLUMN poll_kind TEXT CHECK(poll_kind IS NULL OR poll_kind='meeting')");
  db.exec(`
    CREATE TABLE IF NOT EXISTS poll_meeting_slots (
      poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK(position>=0 AND position<6),
      starts_at INTEGER NOT NULL CHECK(typeof(starts_at)='integer' AND starts_at>0 AND starts_at<=8640000000000000),
      PRIMARY KEY(poll_id,position), UNIQUE(poll_id,starts_at)
    );
    CREATE TABLE IF NOT EXISTS poll_meeting_votes (
      poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
      voter TEXT NOT NULL, slot_index INTEGER NOT NULL CHECK(slot_index>=0 AND slot_index<6),
      created INTEGER NOT NULL, PRIMARY KEY(poll_id,voter),
      FOREIGN KEY(poll_id,slot_index) REFERENCES poll_meeting_slots(poll_id,position)
    );
  `);
  installPollTypeGuard(db);
  installPollBallotGuards(db);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS polls_request ON polls(request_id) WHERE request_id IS NOT NULL');
  const insert = db.prepare('INSERT OR IGNORE INTO posts(id,kind,title,body,category,owner,status,created) VALUES (?,?,?,?,?,?,?,?)');
  seedMemes.forEach(([title, body, color], i) => insert.run(`seed-${i}`, 'arena', title, body, color, 'editor', 'approved', i));
  return db;
}

export function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = action(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
