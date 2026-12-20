#include <stddef.h>
#include <stdint.h>
#include <sqlite3.h>

int64_t probe_sqlite(void) {
    sqlite3 *db = NULL;
    int rc = sqlite3_open(":memory:", &db);
    if (rc == SQLITE_OK)
        rc = sqlite3_exec(db, "CREATE TABLE t(n); BEGIN; INSERT INTO t VALUES(1); ROLLBACK;", NULL, NULL, NULL);
    sqlite3_stmt *query = NULL;
    if (rc == SQLITE_OK)
        rc = sqlite3_prepare_v2(db, "SELECT count(*) FROM t", -1, &query, NULL);
    if (rc == SQLITE_OK && (sqlite3_step(query) != SQLITE_ROW || sqlite3_column_int(query, 0) != 0))
        rc = SQLITE_ERROR;
    int done = sqlite3_finalize(query);
    int closed = sqlite3_close(db);
    return rc || done || closed;
}
