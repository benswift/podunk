-- The tables of an account's repo.sqlite, as this version has them. A change here needs a
-- new file in migrations, because the accounts that exist can't be made again.

-- The repository: an ML-DSA signature of 3,309 bytes and then the signed CAR.
CREATE TABLE head_v1 (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  archive BLOB NOT NULL
);

CREATE TABLE account_v1 (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active INTEGER NOT NULL CHECK (active IN (0, 1))
);

-- SHA-256 digests of the tokens that can still be used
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

-- OAuth's entries, each by the SHA-256 digest of its name
CREATE TABLE ticket_v1 (
  id BLOB PRIMARY KEY,
  value BLOB NOT NULL,
  expires INTEGER NOT NULL
) WITHOUT ROWID;

-- The events that subscribers can still ask for. A commit has the rest of its message as a
-- body, and a sync a CAR whose root is the signed commit. The other kinds have none.
CREATE TABLE event_v1 (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  time TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  kind TEXT NOT NULL CHECK (kind IN ('identity', 'active', 'deactivated', 'sync', 'commit')),
  body BLOB NOT NULL DEFAULT x''
);

CREATE TRIGGER event_trim AFTER INSERT ON event_v1
BEGIN
  DELETE FROM event_v1 WHERE seq <= NEW.seq - 64;
END;

-- The DID document that relays may have read last
CREATE TABLE identity_v1 (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  document BLOB NOT NULL
);
