-- What the server asks of an account's database and changes in it. SQLite doesn't enforce
-- the types of these tables, so the comments say them. The library checks each value again
-- when it reads it. The compiler makes a typed value of each statement: see sql.cinch.

-- Podunk 0.2.0 and earlier keep events in the first of these tables, and later versions in
-- the second. There are both if an earlier version has opened a later one's database.
-- name: count-event-tables
SELECT count(*) FROM sqlite_schema WHERE name IN ('history_v1', 'event_v1');

-- The head

-- name: count-heads
SELECT count(*) FROM head_v1;

-- name: stored-head
-- gives: BLOB
SELECT archive FROM head_v1 WHERE id = 1;

-- name: add-head
-- takes: BLOB
INSERT OR IGNORE INTO head_v1 VALUES (1, :archive);

-- This changes nothing if another head is stored or the account isn't active. With
-- `id = 1`, SQLite overwrites an archive of the same size in place. Without it, SQLite
-- stores a second copy first, which takes up to three times as long.
-- name: replace-head
-- takes: next BLOB, previous BLOB
UPDATE head_v1 SET archive = :next
WHERE id = 1 AND archive = :previous AND (SELECT active FROM account_v1) = 1;

-- name: count-same-heads
-- takes: BLOB
SELECT count(*) FROM head_v1 WHERE id = 1 AND archive = :archive;

-- Events

-- A new account announces itself. SQLite counts on from the number that it starts with.
-- name: add-first-events
-- takes: first INTEGER, commit BLOB
INSERT INTO event_v1 (seq, kind, body)
VALUES (:first, 'identity', x''), (:first + 1, 'active', x''), (:first + 2, 'sync', :commit);

-- name: add-commit-event
-- takes: BLOB
INSERT INTO event_v1 (kind, body) VALUES ('commit', :body);

-- An account that becomes active again sends its signed commit.
-- name: add-active-events
-- takes: BLOB
INSERT INTO event_v1 (kind, body) VALUES ('active', x''), ('sync', :commit);

-- name: add-deactivated-event
INSERT INTO event_v1 (kind) VALUES ('deactivated');

-- Relays may have read another DID document than this one. None reads a new account's
-- document before its server first runs, so its first identity event covers that one.
-- name: add-identity-event
-- takes: BLOB
INSERT INTO event_v1 (kind)
SELECT 'identity' FROM head_v1
WHERE CASE
  WHEN EXISTS (SELECT 1 FROM identity_v1) THEN (SELECT document FROM identity_v1) <> :document
  ELSE NOT EXISTS (SELECT 1 FROM event_v1 WHERE kind = 'identity')
END;

-- name: keep-document
-- takes: BLOB
INSERT OR REPLACE INTO identity_v1 VALUES (1, :document);

-- name: earliest-event
-- gives: INTEGER?
SELECT min(seq) FROM event_v1;

-- name: latest-event
-- gives: INTEGER?
SELECT max(seq) FROM event_v1;

-- name: stored-event
-- takes: INTEGER
-- gives: time TEXT, kind TEXT, body BLOB
SELECT time, kind, body FROM event_v1 WHERE seq = :seq;

-- name: clear-events
DELETE FROM event_v1;

-- The account's state

-- name: active
-- gives: INTEGER
SELECT active FROM account_v1;

-- name: activate
UPDATE account_v1 SET active = 1 WHERE active = 0;

-- name: deactivate
UPDATE account_v1 SET active = 0 WHERE active = 1;

-- This changes nothing if the last minute's requests have used up the limit.
-- name: count-request
-- takes: bucket INTEGER, now INTEGER, most INTEGER
INSERT INTO rate_v1 (bucket, started, attempts) VALUES (:bucket, :now, 1)
ON CONFLICT (bucket) DO UPDATE SET
  attempts = CASE WHEN started <= :now - 60 THEN 1 ELSE attempts + 1 END,
  started = CASE WHEN started <= :now - 60 THEN :now ELSE started END
WHERE started <= :now - 60 OR attempts < :most;

-- Sessions, by the SHA-256 digests of their tokens

-- name: count-session
-- takes: access BLOB, now INTEGER
SELECT count(*) FROM session_v1 WHERE access = :access AND access_exp > :now;

-- name: add-session
-- takes: access BLOB, refresh BLOB, access_exp INTEGER, refresh_exp INTEGER
INSERT INTO session_v1 (access, refresh, access_exp, refresh_exp)
VALUES (:access, :refresh, :access_exp, :refresh_exp);

-- name: rotate-session
-- takes: previous BLOB, now INTEGER, access BLOB, refresh BLOB, access_exp INTEGER, refresh_exp INTEGER
UPDATE session_v1
SET access = :access, refresh = :refresh, access_exp = :access_exp, refresh_exp = :refresh_exp
WHERE refresh = :previous AND refresh_exp > :now;

-- name: remove-session
-- takes: refresh BLOB, now INTEGER
DELETE FROM session_v1 WHERE refresh = :refresh AND refresh_exp > :now;

-- Nobody can refresh these any more.
-- name: expire-sessions
-- takes: INTEGER
DELETE FROM session_v1 WHERE refresh_exp <= :now;

-- name: clear-sessions
DELETE FROM session_v1;

-- OAuth's tickets, by the SHA-256 digests of their names

-- name: stored-ticket
-- takes: id BLOB, now INTEGER
-- gives: BLOB
SELECT value FROM ticket_v1 WHERE id = :id AND expires > :now;

-- One statement reads and deletes, so two callers can't both take a ticket.
-- name: take-ticket
-- takes: id BLOB, now INTEGER
-- gives: BLOB
DELETE FROM ticket_v1 WHERE id = :id AND expires > :now RETURNING value;

-- name: take-pair
-- takes: id BLOB, value BLOB, now INTEGER
DELETE FROM ticket_v1
WHERE value = :value AND EXISTS (SELECT 1 FROM ticket_v1 WHERE id = :id AND expires > :now AND value = :value);

-- name: add-ticket
-- takes: id BLOB, value BLOB, expires INTEGER
INSERT OR IGNORE INTO ticket_v1 (id, value, expires)
SELECT :id, :value, :expires
WHERE (SELECT active FROM account_v1) = 1 AND (SELECT count(*) FROM ticket_v1) < 4096;

-- name: expire-tickets
-- takes: INTEGER
DELETE FROM ticket_v1 WHERE expires <= :now;

-- name: clear-tickets
DELETE FROM ticket_v1;
