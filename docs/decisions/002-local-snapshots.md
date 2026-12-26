# Store the verified head as one SQLite value

Keep the [ML-DSA signature and complete signed CAR](003-post-quantum.md) in the single row
of `head_v1(id, archive)` in `repo.sqlite`. The initial insert is conditional
on an empty table. A subsequent update compares the previous signed archive in the
WHERE clause. SQLite commits the update and [its event](#events) together. A stale writer
changes zero rows. A storage error returns an HTTP error.

Cinch verifies the entire repository when the stored bytes differ from those
it last verified. A write edits the verified tree, signs the new root and
checks the commit from its own blocks. It then stores a complete archive, so
its cost still grows with the size of the repository.
Limit signed archives to 4 MiB and request bodies to 1,000,000 bytes at the
write handler. The HTTP library reads the body before that check.

Only `server create` and `server import` make the database. The server stops if
there is none, if it has no `head_v1`, or if its tables aren't those of this
version or an earlier one. Otherwise it would put an empty repository in place
of the account's after losing the database, or after a return from a version
that keeps the head in another table.

A block table will be needed for incremental sync. Migrate the archive by verifying it against the configured DID and
key before importing any blocks. Until then, stop the process and back up
the whole private directory together. A CAR alone cannot restore the signing
key or bearer token.

## Events

Each event of `subscribeRepos` is a row of `event_v1(seq, time, kind, body)`.
It is written in the transaction that makes the change, so a failed insert
also undoes the change. A commit event's body is its message without the number
and time. The body of a sync event is a CAR with the signed commit at its root.
Identity and account events have no body. The rows carry no ML-DSA signature.
The account's own signature and the blocks prove a commit event, as they do for
a relay.

SQLite numbers the rows and stamps each one with the UTC time. The number sets
the order, even if the clock moves back. A new account starts with an identity
event, an account event and a sync event. The first number is the microsecond of
the first revision. An import makes a new database and a later revision, so an
account that comes back from a backup continues past every number it has used.
A relay stops following a server whose numbers go back.

A trigger keeps the latest 64 events. They include records that have been
deleted since, and a subscriber can read them. A commit event has at most
2,000,000 bytes of blocks, so the events take up to about 130 MB. Treat the
database and backups as private.

## Databases from earlier versions

src/sql/migrations has the tables of 0.1.0, then the changes that 0.2.0 and
0.3.0 made. The server runs those that a database lacks when it first opens it,
all in one transaction, and records them in `_cinch_migrations`. Versions up to
0.3.0 kept no record, so the server recognises their databases by the tables.

0.2.0 and earlier kept the whole archive with every event. The migration from
their tables drops the old events and adds one with the next number, which is a
sync event for an active account and the deactivation for any other. A relay
that was up to date goes on from there. One that was behind gets an
OutdatedCursor notice first.

0.3.0 ignores the record and can use a database that this version has opened.
0.2.0 and earlier number its events from 1 again, in tables of their own. The
server drops those tables when it next opens the database, and its next event
follows the highest number in either.
