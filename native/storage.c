#include <string.h>
#include <sqlite3.h>
#include <stdint.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

// A commit event has the rest of its message as a body, and a sync event has a
// CAR whose root is the signed commit. The other kinds have no body.
static const char schema[] =
    "CREATE TABLE IF NOT EXISTS head_v1("
    "id INTEGER PRIMARY KEY CHECK(id=1), archive BLOB NOT NULL);"
    "CREATE TABLE IF NOT EXISTS event_v1("
    "seq INTEGER PRIMARY KEY AUTOINCREMENT,"
    "time TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),"
    "kind TEXT NOT NULL CHECK(kind IN ('identity','active','deactivated','sync','commit')),"
    "body BLOB NOT NULL DEFAULT x'');"
    "CREATE TRIGGER IF NOT EXISTS event_trim AFTER INSERT ON event_v1"
    " BEGIN DELETE FROM event_v1 WHERE seq<=NEW.seq-64; END;"
    "CREATE TABLE IF NOT EXISTS account_v1("
    "id INTEGER PRIMARY KEY CHECK(id=1), active INTEGER NOT NULL CHECK(active IN (0,1)));"
    "INSERT OR IGNORE INTO account_v1 VALUES(1,1);"
    "CREATE TABLE IF NOT EXISTS identity_v1("
    "id INTEGER PRIMARY KEY CHECK(id=1), document BLOB NOT NULL);"
    "CREATE TABLE IF NOT EXISTS session_v1("
    "access BLOB PRIMARY KEY,refresh BLOB UNIQUE NOT NULL,"
    "access_exp INTEGER NOT NULL,refresh_exp INTEGER NOT NULL) WITHOUT ROWID;"
    "CREATE TABLE IF NOT EXISTS rate_v1("
    "bucket INTEGER PRIMARY KEY,started INTEGER NOT NULL,attempts INTEGER NOT NULL);"
    "CREATE TABLE IF NOT EXISTS ticket_v1("
    "id BLOB PRIMARY KEY,value BLOB NOT NULL,expires INTEGER NOT NULL) WITHOUT ROWID;";

// Podunk 0.2.0 and earlier kept the whole archive with every event. Drop those
// events and go on from the last number with one that gives the present state:
// the head, whose CAR follows a signature of 3,309 bytes, or the deactivation.
// If such a version opened a converted database, event_v1 has old events too.
static const char convert[] =
    "DELETE FROM event_v1;"
    "INSERT INTO event_v1(seq,kind,body) SELECT"
    " (SELECT max(seq)+1 FROM sqlite_sequence WHERE name IN ('history_v1','event_v1')),"
    " iif(active,'sync','deactivated'),iif(active,substr(archive,3310),x'') FROM head_v1,account_v1;"
    "DROP TRIGGER IF EXISTS history_create;DROP TRIGGER IF EXISTS history_append;"
    "DROP TRIGGER IF EXISTS account_transition;DROP TRIGGER IF EXISTS clear_grants;"
    "DROP TABLE IF EXISTS commit_event_v1;DROP TABLE IF EXISTS identity_event_v1;"
    "DROP TABLE IF EXISTS account_event_v1;DROP TABLE IF EXISTS history_time_v1;"
    "DROP TABLE history_v1;";

// Make the tables that are missing and convert old ones in one transaction.
// After a failure, closing the store undoes all of it.
static int prepare(sqlite3 *db) {
    if (sqlite3_exec(db, "BEGIN IMMEDIATE", NULL, NULL, NULL) != SQLITE_OK ||
        sqlite3_exec(db, schema, NULL, NULL, NULL) != SQLITE_OK)
        return 0;
    // Without a column, this only asks whether the table exists.
    int old = sqlite3_table_column_metadata(db, NULL, "history_v1", NULL,
                                            NULL, NULL, NULL, NULL, NULL) == SQLITE_OK;
    if ((old && sqlite3_exec(db, convert, NULL, NULL, NULL) != SQLITE_OK) ||
        sqlite3_exec(db, "COMMIT", NULL, NULL, NULL) != SQLITE_OK)
        return 0;
    // Give the space back if possible. The conversion is complete without it.
    if (old) sqlite3_exec(db, "VACUUM", NULL, NULL, NULL);
    return 1;
}

// All paths are relative to the operator's private account directory. The first
// call makes any table that is missing. If the file disappears after that, later
// calls fail, and never start an empty account.
// The server has one thread, so a plain flag will do.
static sqlite3 *open_store(void) {
    static int prepared = 0;
    struct stat dir;
    if (stat(".", &dir) || dir.st_uid != geteuid() || (dir.st_mode & 077)) return NULL;
    sqlite3 *db = NULL;
    int flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_NOFOLLOW | (prepared ? 0 : SQLITE_OPEN_CREATE);
    if (sqlite3_open_v2("repo.sqlite", &db, flags, NULL) == SQLITE_OK &&
        sqlite3_exec(db, "PRAGMA synchronous=FULL", NULL, NULL, NULL) == SQLITE_OK &&
        (prepared || prepare(db))) {
        prepared = 1;
        return db;
    }
    sqlite3_close(db);
    return NULL;
}

// Open the store for several changes that happen together or not at all.
static sqlite3 *begin(void) {
    sqlite3 *db = open_store();
    if (db && sqlite3_exec(db, "BEGIN IMMEDIATE", NULL, NULL, NULL) == SQLITE_OK) return db;
    sqlite3_close(db);
    return NULL;
}

// Keep the changes unless the result is negative. Closing the store undoes
// what was not committed.
static int64_t finish(sqlite3 *db, int64_t result) {
    if (result >= 0 && sqlite3_exec(db, "COMMIT", NULL, NULL, NULL) != SQLITE_OK) result = -1;
    sqlite3_close(db);
    return result;
}

// What a statement gets for a parameter: some bytes, or a number if the
// address is zero.
struct value {
    uintptr_t bytes;
    int64_t n;
};

// Run a statement. Returns how many rows it changed, or -1.
static int64_t run(sqlite3 *db, const char *sql, int count, const struct value *values) {
    sqlite3_stmt *stmt = NULL;
    int rc = sqlite3_prepare_v2(db, sql, -1, &stmt, NULL);
    for (int i = 0; rc == SQLITE_OK && i < count; i++)
        rc = values[i].bytes
                 ? sqlite3_bind_blob(stmt, i + 1, (void *)values[i].bytes, values[i].n, SQLITE_STATIC)
                 : sqlite3_bind_int64(stmt, i + 1, values[i].n);
    if (rc == SQLITE_OK) rc = sqlite3_step(stmt);
    sqlite3_finalize(stmt);
    return rc == SQLITE_DONE ? sqlite3_changes(db) : -1;
}

// The number that a query gives, or -1.
static int64_t number(const char *sql) {
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) == SQLITE_OK && sqlite3_step(stmt) == SQLITE_ROW)
        result = sqlite3_column_int64(stmt, 0);
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result;
}

static int fits(int64_t size) {
    return size > 0 && size <= 4194304;
}

// Store the first head, unless there is one. The account announces itself with
// an identity event, an account event and a sync event, whose body is a CAR of
// the signed commit. SQLite counts on from the number that the caller chose.
int64_t pds_create(uintptr_t data, int64_t length, uintptr_t commit, int64_t size, int64_t first) {
    if (!fits(length) || !fits(size) || first <= 0) return -1;
    sqlite3 *db = begin();
    if (!db) return -1;
    int64_t added = run(db, "INSERT OR IGNORE INTO head_v1 VALUES(1,?1)", 1, (struct value[]){{data, length}});
    if (added > 0 && run(db, "INSERT INTO event_v1(seq,kind,body)"
                             " VALUES(?1,'identity',x''),(?1+1,'active',x''),(?1+2,'sync',?2)",
                         2, (struct value[]){{0, first}, {commit, size}}) < 0)
        added = -1;
    return finish(db, added);
}

// Remember the DID document, and add an identity event if relays may have read
// another one. No relay reads a new account's document before its server first
// runs, so the event that pds_create wrote covers the first document.
int64_t pds_announce(uintptr_t document, int64_t size) {
    if (size <= 0 || size > 65536) return -1;
    sqlite3 *db = begin();
    if (!db) return -1;
    struct value text = {document, size};
    int64_t done = run(db, "INSERT INTO event_v1(kind) SELECT 'identity' FROM head_v1 WHERE CASE"
                           " WHEN EXISTS(SELECT 1 FROM identity_v1)"
                           " THEN (SELECT document FROM identity_v1)<>?1"
                           " ELSE NOT EXISTS(SELECT 1 FROM event_v1 WHERE kind='identity') END", 1, &text);
    if (done >= 0) done = run(db, "INSERT OR REPLACE INTO identity_v1 VALUES(1,?1)", 1, &text);
    return finish(db, done);
}

// The conditional statement and the event it publishes share a transaction.
// The caller supplies the exact bytes it verified, preventing lost updates.
// With id=1, SQLite overwrites an archive of the same size in place. Without it,
// SQLite stores a second copy first, which takes up to three times as long.
int64_t pds_replace(uintptr_t previous, int64_t size, uintptr_t data, int64_t length,
                    uintptr_t event, int64_t event_size) {
    if (!fits(size) || !fits(length) || !fits(event_size)) return -1;
    sqlite3 *db = begin();
    if (!db) return -1;
    int64_t changed = run(db, "UPDATE head_v1 SET archive=?1 WHERE id=1 AND archive=?2"
                              " AND (SELECT active FROM account_v1)=1",
                          2, (struct value[]){{data, length}, {previous, size}});
    if (changed > 0 && run(db, "INSERT INTO event_v1(kind,body) VALUES('commit',?1)",
                           1, (struct value[]){{event, event_size}}) < 0)
        changed = -1;
    return finish(db, changed);
}

// Copy the head, or only give its size if there is no room for it.
int64_t pds_read(uintptr_t out, int64_t capacity) {
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    if (sqlite3_prepare_v2(db, "SELECT length(archive),CASE WHEN ?1 THEN archive END FROM head_v1"
                               " WHERE id=1 AND typeof(archive)='blob'", -1, &stmt, NULL) == SQLITE_OK &&
        sqlite3_bind_int(stmt, 1, capacity != 0) == SQLITE_OK && sqlite3_step(stmt) == SQLITE_ROW) {
        int64_t n = sqlite3_column_int64(stmt, 0);
        const void *data = sqlite3_column_blob(stmt, 1);
        if (fits(n) && (!capacity || (data && capacity == n))) {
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

// The number of the last or the first event, or zero if there is none.
int64_t pds_bound(int64_t latest) {
    return number(latest ? "SELECT max(seq) FROM event_v1" : "SELECT min(seq) FROM event_v1");
}

// Copy an event, or only give its size if there is no room for it: the time in
// 24 bytes, the kind in 11, then the body.
int64_t pds_event(int64_t seq, uintptr_t out, int64_t capacity) {
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    if (sqlite3_prepare_v2(db, "SELECT time||printf('%-11s',kind),body FROM event_v1 WHERE seq=?1",
                           -1, &stmt, NULL) == SQLITE_OK &&
        sqlite3_bind_int64(stmt, 1, seq) == SQLITE_OK && sqlite3_step(stmt) == SQLITE_ROW) {
        const void *label = sqlite3_column_text(stmt, 0), *body = sqlite3_column_blob(stmt, 1);
        int64_t n = sqlite3_column_bytes(stmt, 1);
        if (label && sqlite3_column_bytes(stmt, 0) == 35 && (!capacity || capacity == n + 35)) {
            if (capacity) memcpy((void *)out, label, 35);
            if (capacity && n) memcpy((char *)out + 35, body, n);
            result = n + 35;
        }
    }
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result;
}

int64_t pds_active(void) {
    return number("SELECT active FROM account_v1");
}

// An account that becomes active again sends its signed commit, which the
// caller supplies as a CAR. Nothing changes if it was active already.
int64_t pds_activate(uintptr_t commit, int64_t size) {
    if (!fits(size)) return -1;
    sqlite3 *db = begin();
    if (!db) return -1;
    int64_t changed = run(db, "UPDATE account_v1 SET active=1 WHERE active=0", 0, NULL);
    if (changed > 0)
        changed = run(db, "INSERT INTO event_v1(kind,body) VALUES('active',x''),('sync',?1)",
                      1, (struct value[]){{commit, size}});
    return finish(db, changed);
}

// A deactivated account keeps its head. Its sessions, its grants and the
// events up to now all go.
int64_t pds_deactivate(void) {
    sqlite3 *db = begin();
    if (!db) return -1;
    int64_t changed = run(db, "UPDATE account_v1 SET active=0 WHERE active=1", 0, NULL);
    if (changed > 0 &&
        sqlite3_exec(db, "DELETE FROM session_v1;DELETE FROM ticket_v1;DELETE FROM event_v1;"
                         "INSERT INTO event_v1(kind) VALUES('deactivated')", NULL, NULL, NULL) != SQLITE_OK)
        changed = -1;
    return finish(db, changed);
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
