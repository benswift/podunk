-- Podunk 0.2.0
CREATE TABLE commit_event_v1 (
  seq INTEGER PRIMARY KEY REFERENCES history_v1 (seq) ON DELETE CASCADE,
  body BLOB NOT NULL
);
