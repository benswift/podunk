#!/bin/sh
# Check the server's tables, migrations and statements with SQLite, and write src/sql.json,
# which tells the compiler their types. With --check, only say whether that is up to date.
set -eu
cd "$(dirname "$0")/../src"

exec ../.work/check-sql sql.json --schema sql/schema.sql \
    --migrations sql/migrations/*.sql --statements sql/statements.sql "$@"
