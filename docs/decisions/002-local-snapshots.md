# Store the verified head as one SQLite value

Keep the [ML-DSA signature and complete signed CAR](003-post-quantum.md) in the single row
of `head_v1(id, archive)` in `repo.sqlite`. The initial insert is conditional
on an empty table. A subsequent update compares the previous signed snapshot in the
WHERE clause. SQLite commits the single statement atomically. A stale writer
changes zero rows. A storage error returns an HTTP error.

Cinch reconstructs and verifies the entire repository before each write and
checks the new archive before storing it. This keeps the existing importer
and exporter on the write path. It costs a full rebuild and retains only the
latest revision. Limit signed snapshots to 4 MiB and request bodies to 64 KiB at the
write handler. The HTTP library reads the body before that check.

A block table and a transactional event log will be needed for incremental
sync. Migrate the snapshot by verifying it against the configured DID and
key before importing any blocks. Until then, stop the process and back up
the whole private directory together. A CAR alone cannot restore the signing
key or bearer token.
