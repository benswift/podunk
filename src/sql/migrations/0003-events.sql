-- Podunk 0.3.0. The versions before it kept the whole archive with every event. Drop those
-- events and go on from the last number with one that gives the present state: the head,
-- whose CAR follows a signature of 3,309 bytes, or the deactivation.
CREATE TABLE event_v1 (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  time TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  kind TEXT NOT NULL CHECK (kind IN ('identity', 'active', 'deactivated', 'sync', 'commit')),
  body BLOB NOT NULL DEFAULT x''
);

CREATE TABLE identity_v1 (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  document BLOB NOT NULL
);

INSERT INTO event_v1 (seq, kind, body)
SELECT
  (SELECT max(seq) + 1 FROM sqlite_sequence WHERE name = 'history_v1'),
  iif(active, 'sync', 'deactivated'),
  iif(active, substr(archive, 3310), x'')
FROM head_v1, account_v1;

CREATE TRIGGER event_trim AFTER INSERT ON event_v1
BEGIN
  DELETE FROM event_v1 WHERE seq <= NEW.seq - 64;
END;

DROP TRIGGER history_create;
DROP TRIGGER history_append;
DROP TRIGGER account_transition;
DROP TRIGGER clear_grants;
DROP TABLE commit_event_v1;
DROP TABLE account_event_v1;
DROP TABLE history_time_v1;
DROP TABLE history_v1;
