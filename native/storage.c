#include <string.h>
#include <sqlite3.h>
#include <stdint.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

// All paths are relative to the operator's private account directory.
static sqlite3 *open_store(void) {
    struct stat dir;
    if (stat(".", &dir) || dir.st_uid != geteuid() || (dir.st_mode & 077)) return NULL;
    sqlite3 *db = NULL;
    if (sqlite3_open_v2("repo.sqlite", &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE |
                        SQLITE_OPEN_NOFOLLOW, NULL) == SQLITE_OK &&
        sqlite3_exec(db, "PRAGMA synchronous=FULL;PRAGMA foreign_keys=ON;"
                         "CREATE TABLE IF NOT EXISTS head_v1("
                         "id INTEGER PRIMARY KEY CHECK(id=1), archive BLOB NOT NULL);"
                         "CREATE TABLE IF NOT EXISTS history_v1("
                         "seq INTEGER PRIMARY KEY AUTOINCREMENT, archive BLOB NOT NULL);"
                         "CREATE TABLE IF NOT EXISTS history_time_v1("
                         "seq INTEGER PRIMARY KEY REFERENCES history_v1(seq) ON DELETE CASCADE,"
                         "time TEXT NOT NULL);"
                         "CREATE TABLE IF NOT EXISTS account_v1("
                         "id INTEGER PRIMARY KEY CHECK(id=1), active INTEGER NOT NULL CHECK(active IN (0,1)));"
                         "INSERT OR IGNORE INTO account_v1 VALUES(1,1);"
                         "CREATE TABLE IF NOT EXISTS account_event_v1("
                         "seq INTEGER PRIMARY KEY REFERENCES history_v1(seq) ON DELETE CASCADE,"
                         "active INTEGER NOT NULL CHECK(active IN (0,1)));"
                         "CREATE TABLE IF NOT EXISTS commit_event_v1("
                         "seq INTEGER PRIMARY KEY REFERENCES history_v1(seq) ON DELETE CASCADE,"
                         "body BLOB NOT NULL);"
                         "CREATE TABLE IF NOT EXISTS identity_event_v1("
                         "seq INTEGER PRIMARY KEY REFERENCES history_v1(seq) ON DELETE CASCADE);"
                         "CREATE TABLE IF NOT EXISTS identity_v1("
                         "id INTEGER PRIMARY KEY CHECK(id=1), document BLOB NOT NULL);"
                         "CREATE TABLE IF NOT EXISTS session_v1("
                         "access BLOB PRIMARY KEY,refresh BLOB UNIQUE NOT NULL,"
                         "access_exp INTEGER NOT NULL,refresh_exp INTEGER NOT NULL) WITHOUT ROWID;"
                         "CREATE TABLE IF NOT EXISTS rate_v1("
                         "bucket INTEGER PRIMARY KEY,started INTEGER NOT NULL,attempts INTEGER NOT NULL);"
                         "CREATE TABLE IF NOT EXISTS ticket_v1("
                         "id BLOB PRIMARY KEY,value BLOB NOT NULL,expires INTEGER NOT NULL) WITHOUT ROWID;"
                         "CREATE TRIGGER IF NOT EXISTS clear_grants AFTER UPDATE OF active ON account_v1"
                         " WHEN NEW.active=0 BEGIN DELETE FROM ticket_v1; END;"
                         "CREATE TRIGGER IF NOT EXISTS account_transition AFTER UPDATE OF active ON account_v1"
                         " WHEN NEW.active != OLD.active BEGIN"
                         " DELETE FROM session_v1 WHERE NEW.active=0;"
                         " DELETE FROM history_v1 WHERE NEW.active=0;"
                         " INSERT INTO history_v1(archive) SELECT archive FROM head_v1;"
                         " INSERT INTO account_event_v1 VALUES(last_insert_rowid(),NEW.active);"
                         " INSERT INTO history_v1(archive) SELECT archive FROM head_v1 WHERE NEW.active=1;"
                         " END;"
                         "CREATE TRIGGER IF NOT EXISTS history_stamp AFTER INSERT ON history_v1"
                         " BEGIN INSERT INTO history_time_v1(seq,time)"
                         " VALUES(NEW.seq,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;"
                         "CREATE TRIGGER IF NOT EXISTS history_create AFTER INSERT ON head_v1"
                         " BEGIN INSERT INTO history_v1(archive) VALUES(NEW.archive); END;"
                         "CREATE TRIGGER IF NOT EXISTS history_append AFTER UPDATE OF archive ON head_v1"
                         " WHEN NEW.archive != OLD.archive BEGIN"
                         " INSERT INTO history_v1(archive) VALUES(NEW.archive);"
                         " DELETE FROM history_v1 WHERE seq <= (SELECT MAX(seq) FROM history_v1)-64;"
                         " END;",
                     NULL, NULL, NULL) == SQLITE_OK)
        return db;
    sqlite3_close(db);
    return NULL;
}

// Store the first head, unless there is one. The history begins with an
// identity event and an account event. The history_create trigger adds the
// head after them. SQLite counts on from the number the caller chose.
int64_t pds_create(uintptr_t data, int64_t length, int64_t first) {
    if (length <= 0 || length > 4194304 || first <= 0) return -1;
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t status = -1;
    if (sqlite3_exec(db, "BEGIN IMMEDIATE", NULL, NULL, NULL) != SQLITE_OK ||
        sqlite3_prepare_v2(db, "INSERT INTO history_v1(seq,archive)"
                               " SELECT ?1+step,?2 FROM (SELECT 0 AS step UNION ALL SELECT 1)"
                               " WHERE NOT EXISTS(SELECT 1 FROM head_v1)",
                           -1, &stmt, NULL) != SQLITE_OK ||
        sqlite3_bind_int64(stmt, 1, first) != SQLITE_OK ||
        sqlite3_bind_blob(stmt, 2, (void *)data, length, SQLITE_STATIC) != SQLITE_OK ||
        sqlite3_step(stmt) != SQLITE_DONE)
        goto done;
    int added = sqlite3_changes(db);
    int rc = sqlite3_finalize(stmt);
    stmt = NULL;
    if (rc != SQLITE_OK) goto done;
    if (!added)
        status = 0;
    else if (sqlite3_exec(db, "INSERT INTO identity_event_v1 SELECT MIN(seq) FROM history_v1;"
                              "INSERT INTO account_event_v1 SELECT MAX(seq),1 FROM history_v1;"
                              "INSERT INTO head_v1 SELECT 1,archive FROM history_v1 LIMIT 1;"
                              "COMMIT", NULL, NULL, NULL) == SQLITE_OK)
        status = 1;
done:
    sqlite3_finalize(stmt);
    if (!sqlite3_get_autocommit(db)) sqlite3_exec(db, "ROLLBACK", NULL, NULL, NULL);
    sqlite3_close(db);
    return status;
}

// Remember the DID document, and add an identity event if relays may have read
// another one. No relay reads a new account's document before its server first
// runs, so the event that pds_create wrote covers the first document.
int64_t pds_announce(uintptr_t document, int64_t size) {
    if (size <= 0 || size > 65536) return -1;
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t status = -1;
    if (sqlite3_exec(db, "BEGIN IMMEDIATE", NULL, NULL, NULL) != SQLITE_OK ||
        sqlite3_prepare_v2(db, "INSERT INTO history_v1(archive) SELECT archive FROM head_v1 WHERE CASE"
                               " WHEN EXISTS(SELECT 1 FROM identity_v1)"
                               " THEN (SELECT document FROM identity_v1)<>?1"
                               " ELSE NOT EXISTS(SELECT 1 FROM identity_event_v1) END",
                           -1, &stmt, NULL) != SQLITE_OK ||
        sqlite3_bind_blob(stmt, 1, (void *)document, size, SQLITE_STATIC) != SQLITE_OK ||
        sqlite3_step(stmt) != SQLITE_DONE)
        goto done;
    int added = sqlite3_changes(db);
    sqlite3_finalize(stmt);
    stmt = NULL;
    if ((added && sqlite3_exec(db, "INSERT INTO identity_event_v1 VALUES(last_insert_rowid())",
                               NULL, NULL, NULL) != SQLITE_OK) ||
        sqlite3_prepare_v2(db, "INSERT OR REPLACE INTO identity_v1 VALUES(1,?1)", -1, &stmt, NULL) != SQLITE_OK ||
        sqlite3_bind_blob(stmt, 1, (void *)document, size, SQLITE_STATIC) != SQLITE_OK ||
        sqlite3_step(stmt) != SQLITE_DONE)
        goto done;
    int rc = sqlite3_finalize(stmt);
    stmt = NULL;
    if (rc == SQLITE_OK && sqlite3_exec(db, "COMMIT", NULL, NULL, NULL) == SQLITE_OK) status = 1;
done:
    sqlite3_finalize(stmt);
    if (!sqlite3_get_autocommit(db)) sqlite3_exec(db, "ROLLBACK", NULL, NULL, NULL);
    sqlite3_close(db);
    return status;
}

// The conditional statement and the event it publishes share a transaction.
// The caller supplies the exact bytes it verified, preventing lost updates.
int64_t pds_replace(uintptr_t previous, int64_t size, uintptr_t data, int64_t length,
                    uintptr_t event, int64_t event_size) {
    if (length <= 0 || length > 4194304 || size <= 0 || size > 4194304 ||
        event_size < 0 || event_size > 4194304) return -1;
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t status = -1;
    if (sqlite3_exec(db, "BEGIN IMMEDIATE", NULL, NULL, NULL) != SQLITE_OK ||
        sqlite3_prepare_v2(db, "UPDATE head_v1 SET archive=?1 WHERE id=1 AND archive=?2"
                               " AND (SELECT active FROM account_v1)=1", -1, &stmt, NULL) != SQLITE_OK ||
        sqlite3_bind_blob(stmt, 1, (void *)data, length, SQLITE_STATIC) != SQLITE_OK ||
        sqlite3_bind_blob(stmt, 2, (void *)previous, size, SQLITE_STATIC) != SQLITE_OK ||
        sqlite3_step(stmt) != SQLITE_DONE)
        goto done;
    int changed = sqlite3_changes(db);
    int rc = sqlite3_finalize(stmt);
    stmt = NULL;
    if (rc != SQLITE_OK) goto done;
    if (changed && event_size) {
        if (sqlite3_prepare_v2(db, "INSERT INTO commit_event_v1 SELECT MAX(seq),?1 FROM history_v1",
                               -1, &stmt, NULL) != SQLITE_OK ||
            sqlite3_bind_blob(stmt, 1, (void *)event, event_size, SQLITE_STATIC) != SQLITE_OK ||
            sqlite3_step(stmt) != SQLITE_DONE)
            goto done;
        rc = sqlite3_finalize(stmt);
        stmt = NULL;
        if (rc != SQLITE_OK) goto done;
    }
    if (sqlite3_exec(db, "COMMIT", NULL, NULL, NULL) == SQLITE_OK) status = changed;
done:
    sqlite3_finalize(stmt);
    if (!sqlite3_get_autocommit(db)) sqlite3_exec(db, "ROLLBACK", NULL, NULL, NULL);
    sqlite3_close(db);
    return status;
}

int64_t pds_read(uintptr_t out, int64_t capacity) {
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    if (sqlite3_prepare_v2(db, "SELECT archive FROM head_v1 WHERE id=1", -1, &stmt, NULL) == SQLITE_OK &&
        sqlite3_step(stmt) == SQLITE_ROW && sqlite3_column_type(stmt, 0) == SQLITE_BLOB) {
        const void *data = sqlite3_column_blob(stmt, 0);
        int n = sqlite3_column_bytes(stmt, 0);
        if (data && n > 0 && n <= 4194304 && (!capacity || capacity == n)) {
            if (capacity) memcpy((void *)out, data, n);
            result = n;
        }
    }
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result;
}

// Only SHA-256 digests of server-issued tokens enter SQLite. The
// issuing operations use one statement each, including the old-token check.
int64_t pds_session(int64_t op, uintptr_t buf, int64_t len, int64_t now,
                    int64_t access_exp, int64_t refresh_exp) {
    static const char *const statements[] = {
        "SELECT 1 FROM session_v1 WHERE access=?1 AND access_exp>?2",
        "DELETE FROM session_v1 WHERE refresh=?1 AND refresh_exp>?2",
        "INSERT INTO session_v1(access,refresh,access_exp,refresh_exp) VALUES(?3,?4,?5,?6)",
        ("UPDATE session_v1 SET access=?3,refresh=?4,access_exp=?5,refresh_exp=?6"
        " WHERE refresh=?1 AND refresh_exp>?2")
    };
    if (op < 0 || op > 3 || !buf || len != (op < 2 ? 32 : 96) || now <= 0)
        return -1;
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    const unsigned char *bytes = (const unsigned char *)buf;
    // Each login first drops the sessions nobody can refresh any more.
    if (op == 2) {
        if (sqlite3_prepare_v2(db, "DELETE FROM session_v1 WHERE refresh_exp<=?1", -1, &stmt, NULL) != SQLITE_OK ||
            sqlite3_bind_int64(stmt, 1, now) != SQLITE_OK || sqlite3_step(stmt) != SQLITE_DONE)
            goto done;
        sqlite3_finalize(stmt);
        stmt = NULL;
    }
    if (sqlite3_prepare_v2(db, statements[op], -1, &stmt, NULL) != SQLITE_OK ||
        sqlite3_bind_blob(stmt, 1, bytes, 32, SQLITE_STATIC) != SQLITE_OK ||
        sqlite3_bind_int64(stmt, 2, now) != SQLITE_OK)
        goto done;
    if (op >= 2 && (sqlite3_bind_blob(stmt, 3, bytes+32, 32, SQLITE_STATIC) != SQLITE_OK ||
                    sqlite3_bind_blob(stmt, 4, bytes+64, 32, SQLITE_STATIC) != SQLITE_OK ||
                    sqlite3_bind_int64(stmt, 5, access_exp) != SQLITE_OK ||
                    sqlite3_bind_int64(stmt, 6, refresh_exp) != SQLITE_OK))
        goto done;
    int rc = sqlite3_step(stmt);
    if (op == 0 && rc == SQLITE_ROW) result = 1;
    else if (rc == SQLITE_DONE) result = op ? sqlite3_changes(db) : 0;
done:
    if (sqlite3_finalize(stmt) != SQLITE_OK) result = -1;
    sqlite3_close(db);
    return result;
}

// Query the retained sequence bounds without copying any archives.
int64_t pds_bound(int64_t latest) {
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    const char *sql = latest ? "SELECT MAX(seq) FROM history_v1"
                             : "SELECT MIN(seq) FROM history_time_v1";
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) == SQLITE_OK &&
        sqlite3_step(stmt) == SQLITE_ROW)
        result = sqlite3_column_int64(stmt, 0);
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result;
}

// Copy one row, a 24-byte time and then a payload. Rows are immutable.
// Return zero if there is none, or if it aged out between reads.
static int64_t read_stamped(const char *sql, int64_t seq, uintptr_t out, int64_t capacity) {
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) == SQLITE_OK &&
        sqlite3_bind_int64(stmt, 1, seq) == SQLITE_OK) {
        int rc = sqlite3_step(stmt);
        if (rc == SQLITE_DONE) result = 0;
        if (rc == SQLITE_ROW) {
            const unsigned char *time = sqlite3_column_text(stmt, 0);
            const void *data = sqlite3_column_blob(stmt, 1);
            int n = sqlite3_column_bytes(stmt, 1);
            if (time && sqlite3_column_bytes(stmt, 0) == 24 && data &&
                n > 0 && n <= 4194304 && (!capacity || (out && capacity == n + 24))) {
                if (capacity) {
                    memcpy((void *)out, time, 24);
                    memcpy((unsigned char *)out + 24, data, n);
                }
                result = n + 24;
            }
        }
    }
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result;
}

int64_t pds_history(int64_t seq, uintptr_t out, int64_t capacity) {
    return read_stamped("SELECT time,archive FROM history_v1 JOIN history_time_v1 USING(seq) WHERE seq=?1",
                        seq, out, capacity);
}

int64_t pds_commit_event(int64_t seq, uintptr_t out, int64_t capacity) {
    return read_stamped("SELECT time,body FROM commit_event_v1 JOIN history_time_v1 USING(seq) WHERE seq=?1",
                        seq, out, capacity);
}

// op 0 reads state, 1 activates, 2 deactivates. A transition and its
// history entries share the SQLite statement's rollback boundary.
int64_t pds_active(int64_t op) {
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    if (op) {
        if (sqlite3_prepare_v2(db, "UPDATE account_v1 SET active=?1 WHERE id=1"
                              " AND EXISTS(SELECT 1 FROM head_v1)", -1, &stmt, NULL) == SQLITE_OK &&
            sqlite3_bind_int(stmt, 1, op == 1) == SQLITE_OK &&
            sqlite3_step(stmt) == SQLITE_DONE && sqlite3_changes(db) == 1)
            result = op == 1;
    } else if (sqlite3_prepare_v2(db, "SELECT active FROM account_v1 WHERE id=1",
                                  -1, &stmt, NULL) == SQLITE_OK && sqlite3_step(stmt) == SQLITE_ROW) {
        result = sqlite3_column_int(stmt, 0);
    }
    if (sqlite3_finalize(stmt) != SQLITE_OK) result = -1;
    sqlite3_close(db);
    return result;
}

// Zero stands for a commit, which has no row of its own here.
int64_t pds_event_kind(int64_t seq) {
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    if (sqlite3_prepare_v2(db, "SELECT active+1 FROM account_event_v1 WHERE seq=?1"
                              " UNION ALL SELECT 3 FROM identity_event_v1 WHERE seq=?1",
                          -1, &stmt, NULL) == SQLITE_OK && sqlite3_bind_int64(stmt, 1, seq) == SQLITE_OK) {
        int rc = sqlite3_step(stmt);
        if (rc == SQLITE_ROW) result = sqlite3_column_int(stmt, 0);
        if (rc == SQLITE_DONE) result = 0;
    }
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result;
}

// Opaque expiring entries. The caller supplies a domain-separated digest,
// never the raw credential. Consume uses DELETE RETURNING, so two callers
// cannot both exchange the same authorisation code or refresh token.
int64_t pds_ticket(int64_t op, uintptr_t digest, int64_t key_len, uintptr_t payload,
                   int64_t size, int64_t now, int64_t expires) {
    static const char *const sql[] = {
        "SELECT value FROM ticket_v1 WHERE id=?1 AND expires>?2",
        "DELETE FROM ticket_v1 WHERE id=?1 AND expires>?2 RETURNING value",
        ("INSERT OR IGNORE INTO ticket_v1(id,value,expires) SELECT ?1,?3,?4"
        " WHERE (SELECT active FROM account_v1)=1 AND (SELECT count(*) FROM ticket_v1)<4096"),
        ("DELETE FROM ticket_v1 WHERE value=?3 AND EXISTS"
         " (SELECT 1 FROM ticket_v1 WHERE id=?1 AND expires>?2 AND value=?3)")
    };
    if (op < 0 || op > 3 || key_len != 32 || !digest || !payload ||
        size < 1 || size > 4096 || now <= 0 || (op == 2 && expires <= now)) return -1;
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    if (op == 2) {
        if (sqlite3_prepare_v2(db, "DELETE FROM ticket_v1 WHERE expires<=?1", -1, &stmt, NULL) != SQLITE_OK ||
            sqlite3_bind_int64(stmt, 1, now) != SQLITE_OK || sqlite3_step(stmt) != SQLITE_DONE)
            goto done;
        sqlite3_finalize(stmt);
        stmt = NULL;
    }
    if (sqlite3_prepare_v2(db, sql[op], -1, &stmt, NULL) != SQLITE_OK ||
        sqlite3_bind_blob(stmt, 1, (void *)digest, 32, SQLITE_STATIC) != SQLITE_OK ||
        sqlite3_bind_int64(stmt, 2, now) != SQLITE_OK) goto done;
    if (op == 3) {
        if (sqlite3_bind_blob(stmt, 3, (void *)payload, size, SQLITE_STATIC) == SQLITE_OK &&
            sqlite3_step(stmt) == SQLITE_DONE)
            result = sqlite3_changes(db);
    } else if (op == 2) {
        if (sqlite3_bind_blob(stmt, 3, (void *)payload, size, SQLITE_STATIC) == SQLITE_OK &&
            sqlite3_bind_int64(stmt, 4, expires) == SQLITE_OK && sqlite3_step(stmt) == SQLITE_DONE)
            result = sqlite3_changes(db);
    } else {
        int rc = sqlite3_step(stmt);
        if (rc == SQLITE_DONE) result = 0;
        if (rc == SQLITE_ROW) {
            int n = sqlite3_column_bytes(stmt, 0);
            const void *data = sqlite3_column_blob(stmt, 0);
            if (data && n > 0 && n <= size) {
                memcpy((void *)payload, data, n);
                if (sqlite3_step(stmt) == SQLITE_DONE) result = n;
            }
        }
    }
done:
    if (sqlite3_finalize(stmt) != SQLITE_OK) result = -1;
    sqlite3_close(db);
    return result;
}

// One budget per operation for this single account. Never trust forwarded
// client IPs. Reset on the first attempt after the window has elapsed.
int64_t pds_allow(int64_t bucket, int64_t limit) {
    time_t now = time(NULL);
    if (now <= 0 || limit <= 0) return -1;
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t allowed = -1;
    const char *sql =
        "INSERT INTO rate_v1(bucket,started,attempts) VALUES(?1,?2,1)"
        " ON CONFLICT(bucket) DO UPDATE SET"
        " attempts=CASE WHEN started<=?2-60 THEN 1 ELSE attempts+1 END,"
        " started=CASE WHEN started<=?2-60 THEN ?2 ELSE started END"
        " WHERE started<=?2-60 OR attempts<?3";
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) == SQLITE_OK &&
        sqlite3_bind_int64(stmt, 1, bucket) == SQLITE_OK &&
        sqlite3_bind_int64(stmt, 2, now) == SQLITE_OK &&
        sqlite3_bind_int64(stmt, 3, limit) == SQLITE_OK &&
        sqlite3_step(stmt) == SQLITE_DONE)
        allowed = sqlite3_changes(db);
    if (sqlite3_finalize(stmt) != SQLITE_OK) allowed = -1;
    sqlite3_close(db);
    return allowed;
}

// Recovery must invalidate both credential stores or neither. Compare
// the verified head again under the write lock before changing anything.
int64_t pds_clear_grants(uintptr_t packed, int64_t size) {
    if (!packed || size <= 0 || size > 4194304) return -1;
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    if (sqlite3_exec(db, "BEGIN IMMEDIATE", NULL, NULL, NULL) != SQLITE_OK)
        goto done;
    if (sqlite3_prepare_v2(db, "SELECT 1 FROM head_v1 WHERE id=1 AND archive=?1",
                           -1, &stmt, NULL) != SQLITE_OK ||
        sqlite3_bind_blob(stmt, 1, (void *)packed, size, SQLITE_STATIC) != SQLITE_OK ||
        sqlite3_step(stmt) != SQLITE_ROW)
        goto done;
    int rc = sqlite3_finalize(stmt);
    stmt = NULL;
    if (rc == SQLITE_OK &&
        sqlite3_exec(db, "DELETE FROM session_v1;DELETE FROM ticket_v1;COMMIT",
                     NULL, NULL, NULL) == SQLITE_OK)
        result = 1;
done:
    sqlite3_finalize(stmt);
    if (!sqlite3_get_autocommit(db)) sqlite3_exec(db, "ROLLBACK", NULL, NULL, NULL);
    sqlite3_close(db);
    return result;
}
