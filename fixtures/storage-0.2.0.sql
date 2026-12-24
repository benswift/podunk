-- What podunk 0.2.0 runs when it opens a database, from native/storage.c at v0.2.0.
PRAGMA synchronous=FULL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS head_v1(id INTEGER PRIMARY KEY CHECK(id=1), archive BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS history_v1(seq INTEGER PRIMARY KEY AUTOINCREMENT, archive BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS history_time_v1(seq INTEGER PRIMARY KEY REFERENCES history_v1(seq) ON DELETE CASCADE,time TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS account_v1(id INTEGER PRIMARY KEY CHECK(id=1), active INTEGER NOT NULL CHECK(active IN (0,1)));
INSERT OR IGNORE INTO account_v1 VALUES(1,1);
CREATE TABLE IF NOT EXISTS account_event_v1(seq INTEGER PRIMARY KEY REFERENCES history_v1(seq) ON DELETE CASCADE,active INTEGER NOT NULL CHECK(active IN (0,1)));
CREATE TABLE IF NOT EXISTS commit_event_v1(seq INTEGER PRIMARY KEY REFERENCES history_v1(seq) ON DELETE CASCADE,body BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS session_v1(access BLOB PRIMARY KEY,refresh BLOB UNIQUE NOT NULL,access_exp INTEGER NOT NULL,refresh_exp INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS rate_v1(bucket INTEGER PRIMARY KEY,started INTEGER NOT NULL,attempts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ticket_v1(id BLOB PRIMARY KEY,value BLOB NOT NULL,expires INTEGER NOT NULL) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS clear_grants AFTER UPDATE OF active ON account_v1 WHEN NEW.active=0 BEGIN DELETE FROM ticket_v1; END;
CREATE TRIGGER IF NOT EXISTS account_transition AFTER UPDATE OF active ON account_v1 WHEN NEW.active != OLD.active BEGIN DELETE FROM session_v1 WHERE NEW.active=0; DELETE FROM history_v1 WHERE NEW.active=0; INSERT INTO history_v1(archive) SELECT archive FROM head_v1; INSERT INTO account_event_v1 VALUES(last_insert_rowid(),NEW.active); INSERT INTO history_v1(archive) SELECT archive FROM head_v1 WHERE NEW.active=1; END;
CREATE TRIGGER IF NOT EXISTS history_stamp AFTER INSERT ON history_v1 BEGIN INSERT INTO history_time_v1(seq,time) VALUES(NEW.seq,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER IF NOT EXISTS history_create AFTER INSERT ON head_v1 BEGIN INSERT INTO history_v1(archive) VALUES(NEW.archive); END;
CREATE TRIGGER IF NOT EXISTS history_append AFTER UPDATE OF archive ON head_v1 WHEN NEW.archive != OLD.archive BEGIN INSERT INTO history_v1(archive) VALUES(NEW.archive); DELETE FROM history_v1 WHERE seq <= (SELECT MAX(seq) FROM history_v1)-64; END;
