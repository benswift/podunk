# Store the verified head as one SQLite value

Keep the [ML-DSA signature and complete signed CAR](003-post-quantum.md) in the single row
of `head_v1(id, archive)` in `repo.sqlite`. The initial insert is conditional
on an empty table. A subsequent update compares the previous signed snapshot in the
WHERE clause. SQLite commits the single statement atomically. A stale writer
changes zero rows. A storage error returns an HTTP error.

Cinch verifies the entire repository when the stored bytes differ from those
it last verified. A write edits the verified tree, signs the new root and
checks the commit from its own blocks. It then stores a complete archive, so
its cost still grows with the size of the repository.
Limit signed snapshots to 4 MiB and request bodies to 1,000,000 bytes at the
write handler. The HTTP library reads the body before that check.

A block table will be needed for incremental sync. Migrate the snapshot by verifying it against the configured DID and
key before importing any blocks. Until then, stop the process and back up
the whole private directory together. A CAR alone cannot restore the signing
key or bearer token.

## Bounded history

SQLite triggers append the packed snapshot to `history_v1(seq, archive)`
on initial creation and each change of head. The sequence uses an
autoincrementing integer. Trimming to the latest 64 events runs within
the same statement as the update. A failed history insert rolls back the
head. Existing accounts start their history at the next changed snapshot.

A new account starts with three rows that hold the same snapshot: an
identity event, an account event and the head. `identity_event_v1(seq)` and
`account_event_v1(seq, active)` mark the first two. The first row's number is
the microsecond of the first revision. An import makes a new database and a
later revision, so an account that comes back from a backup continues past
every number it has used. A relay stops following a server whose numbers go
back. A database from 0.2.0 or earlier keeps its numbers, which start at 1.

This retains up to 256 MiB of historical payloads, including deleted
records. Treat the database and backups as private. A history entry is
a local snapshot, not a signed network event. Consumers must verify each
archive before using it. Subscribers can receive retained records via WebSocket replay.

## Commit events

A write inserts the body of its commit event into
`commit_event_v1(seq, body)` in the transaction that replaces the head. The
body is the message without its number and time, which come from the history
row. It carries no ML-DSA signature. The account's own signature and the
event's blocks prove it, as they do for a relay. Trimming the history also
deletes the event.

## Commit times

An insert trigger on history_v1 records the UTC commit time in
`history_time_v1(seq, time)`. Both rows belong to the head transaction.
Deleting a retained snapshot cascades to its timestamp. A separate table
allows existing databases to keep their snapshots without inventing
timestamps for earlier revisions. Replay must treat missing timestamps
as a gap. Sequence numbers determine order even if the clock moves back.
