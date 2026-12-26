-- Podunk 0.1.0. A new account starts here too.
CREATE TABLE head_v1 (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  archive BLOB NOT NULL
);

CREATE TABLE history_v1 (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  archive BLOB NOT NULL
);

CREATE TABLE history_time_v1 (
  seq INTEGER PRIMARY KEY REFERENCES history_v1 (seq) ON DELETE CASCADE,
  time TEXT NOT NULL
);

CREATE TABLE account_v1 (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active INTEGER NOT NULL CHECK (active IN (0, 1))
);

INSERT INTO account_v1 VALUES (1, 1);

CREATE TABLE account_event_v1 (
  seq INTEGER PRIMARY KEY REFERENCES history_v1 (seq) ON DELETE CASCADE,
  active INTEGER NOT NULL CHECK (active IN (0, 1))
);

CREATE TABLE session_v1 (
  access BLOB PRIMARY KEY,
  refresh BLOB UNIQUE NOT NULL,
  access_exp INTEGER NOT NULL,
  refresh_exp INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE rate_v1 (
  bucket INTEGER PRIMARY KEY,
  started INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);

CREATE TABLE ticket_v1 (
  id BLOB PRIMARY KEY,
  value BLOB NOT NULL,
  expires INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TRIGGER clear_grants AFTER UPDATE OF active ON account_v1 WHEN NEW.active = 0
BEGIN
  DELETE FROM ticket_v1;
END;

CREATE TRIGGER account_transition AFTER UPDATE OF active ON account_v1 WHEN NEW.active != OLD.active
BEGIN
  DELETE FROM session_v1 WHERE NEW.active = 0;
  DELETE FROM history_v1 WHERE NEW.active = 0;
  INSERT INTO history_v1 (archive) SELECT archive FROM head_v1;
  INSERT INTO account_event_v1 VALUES (last_insert_rowid(), NEW.active);
  INSERT INTO history_v1 (archive) SELECT archive FROM head_v1 WHERE NEW.active = 1;
END;

CREATE TRIGGER history_stamp AFTER INSERT ON history_v1
BEGIN
  INSERT INTO history_time_v1 (seq, time) VALUES (NEW.seq, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER history_create AFTER INSERT ON head_v1
BEGIN
  INSERT INTO history_v1 (archive) VALUES (NEW.archive);
END;

CREATE TRIGGER history_append AFTER UPDATE OF archive ON head_v1 WHEN NEW.archive != OLD.archive
BEGIN
  INSERT INTO history_v1 (archive) VALUES (NEW.archive);
  DELETE FROM history_v1 WHERE seq <= (SELECT max(seq) FROM history_v1) - 64;
END;
