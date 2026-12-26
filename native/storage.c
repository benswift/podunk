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

// Whether a table exists. Without a column, SQLite only looks for the table.
static int has_table(sqlite3 *db, const char *name) {
    return sqlite3_table_column_metadata(db, NULL, name, NULL, NULL, NULL, NULL, NULL, NULL) == SQLITE_OK;
}

// Whether a database has nothing in it, as a new file does.
static int is_empty(sqlite3 *db) {
    sqlite3_stmt *stmt = NULL;
    int rc = sqlite3_prepare_v2(db, "SELECT 1 FROM sqlite_schema", -1, &stmt, NULL);
    if (rc == SQLITE_OK) rc = sqlite3_step(stmt);
    sqlite3_finalize(stmt);
    return rc == SQLITE_DONE;
}

// Make the tables that are missing and convert old ones in one transaction. A
// database without our head table is from a later version or from something else,
// so leave it as it is. After a failure, closing the store undoes everything.
static int prepare(sqlite3 *db, int create) {
    if (sqlite3_exec(db, "BEGIN IMMEDIATE", NULL, NULL, NULL) != SQLITE_OK ||
        !(has_table(db, "head_v1") || (create && is_empty(db))) ||
        sqlite3_exec(db, schema, NULL, NULL, NULL) != SQLITE_OK)
        return 0;
    int old = has_table(db, "history_v1");
    if ((old && sqlite3_exec(db, convert, NULL, NULL, NULL) != SQLITE_OK) ||
        sqlite3_exec(db, "COMMIT", NULL, NULL, NULL) != SQLITE_OK)
        return 0;
    // Give the space back if possible. The conversion is complete without it.
    if (old) sqlite3_exec(db, "VACUUM", NULL, NULL, NULL);
    return 1;
}

// All paths are relative to the operator's private account directory. Only a
// caller that creates an account makes the file. Without one every other call
// fails, so a lost database never becomes an empty account. The first call makes
// any table that is missing.
// The server has one thread, so a plain flag will do.
static sqlite3 *open_store(int create) {
    static int prepared = 0;
    struct stat dir;
    if (stat(".", &dir) || dir.st_uid != geteuid() || (dir.st_mode & 077)) return NULL;
    sqlite3 *db = NULL;
    int flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_NOFOLLOW | (create ? SQLITE_OPEN_CREATE : 0);
    if (sqlite3_open_v2("repo.sqlite", &db, flags, NULL) == SQLITE_OK &&
        sqlite3_exec(db, "PRAGMA synchronous=FULL", NULL, NULL, NULL) == SQLITE_OK &&
        (prepared || prepare(db, create))) {
        prepared = 1;
        return db;
    }
    sqlite3_close(db);
    return NULL;
}

// Open the store for several changes that happen together or not at all.
static sqlite3 *begin(int create) {
    sqlite3 *db = open_store(create);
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

// Run a statement. Returns how many rows it changed, or for a query whether it
// gives a row, or -1.
static int64_t run(sqlite3 *db, const char *sql, int count, const struct value *values) {
    sqlite3_stmt *stmt = NULL;
    int rc = sqlite3_prepare_v2(db, sql, -1, &stmt, NULL);
    for (int i = 0; rc == SQLITE_OK && i < count; i++)
        rc = values[i].bytes
                 ? sqlite3_bind_blob(stmt, i + 1, (void *)values[i].bytes, values[i].n, SQLITE_STATIC)
                 : sqlite3_bind_int64(stmt, i + 1, values[i].n);
    if (rc == SQLITE_OK) rc = sqlite3_step(stmt);
    int query = sqlite3_column_count(stmt) > 0;
    sqlite3_finalize(stmt);
    if (query) return rc == SQLITE_ROW ? 1 : rc == SQLITE_DONE ? 0 : -1;
    return rc == SQLITE_DONE ? sqlite3_changes(db) : -1;
}

// Run a statement that needs no other.
static int64_t run_alone(const char *sql, int count, const struct value *values) {
    sqlite3 *db = open_store(0);
    int64_t result = db ? run(db, sql, count, values) : -1;
    sqlite3_close(db);
    return result;
}

// The number that a query gives, or -1.
static int64_t number(const char *sql) {
    sqlite3 *db = open_store(0);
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
    sqlite3 *db = begin(1);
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
    sqlite3 *db = begin(0);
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
    sqlite3 *db = begin(0);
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
    sqlite3 *db = open_store(0);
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
    struct value values[] = {{buf, 32}, {0, now}, {buf + 32, 32}, {buf + 64, 32}, {0, access_exp}, {0, refresh_exp}};
    // Each login first drops the sessions nobody can refresh any more.
    if (op == 2 && run_alone("DELETE FROM session_v1 WHERE refresh_exp<=?1", 1, values + 1) < 0) return -1;
    return run_alone(statements[op], op < 2 ? 2 : 6, values);
}

// The number of the last or the first event, or zero if there is none.
int64_t pds_bound(int64_t latest) {
    return number(latest ? "SELECT max(seq) FROM event_v1" : "SELECT min(seq) FROM event_v1");
}

// Copy an event, or only give its size if there is no room for it: the time in
// 24 bytes, the kind in 11, then the body.
int64_t pds_event(int64_t seq, uintptr_t out, int64_t capacity) {
    sqlite3 *db = open_store(0);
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
    sqlite3 *db = begin(0);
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
    sqlite3 *db = begin(0);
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
    struct value values[] = {{digest, 32}, {0, now}, {payload, size}, {0, expires}};
    if (op == 2 && run_alone("DELETE FROM ticket_v1 WHERE expires<=?1", 1, values + 1) < 0) return -1;
    if (op >= 2) return run_alone(sql[op], op == 2 ? 4 : 3, values);
    sqlite3 *db = open_store(0);
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    int64_t result = -1;
    if (sqlite3_prepare_v2(db, sql[op], -1, &stmt, NULL) == SQLITE_OK &&
        sqlite3_bind_blob(stmt, 1, (void *)digest, 32, SQLITE_STATIC) == SQLITE_OK &&
        sqlite3_bind_int64(stmt, 2, now) == SQLITE_OK) {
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
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result;
}

// One budget per operation for this single account. Never trust forwarded
// client IPs. Reset on the first attempt after the window has elapsed.
int64_t pds_allow(int64_t bucket, int64_t limit) {
    time_t now = time(NULL);
    if (now <= 0 || limit <= 0) return -1;
    return run_alone("INSERT INTO rate_v1(bucket,started,attempts) VALUES(?1,?2,1)"
                     " ON CONFLICT(bucket) DO UPDATE SET"
                     " attempts=CASE WHEN started<=?2-60 THEN 1 ELSE attempts+1 END,"
                     " started=CASE WHEN started<=?2-60 THEN ?2 ELSE started END"
                     " WHERE started<=?2-60 OR attempts<?3",
                     3, (struct value[]){{0, bucket}, {0, now}, {0, limit}});
}

// Recovery must invalidate both credential stores or neither. Compare
// the verified head again under the write lock before changing anything.
int64_t pds_clear_grants(uintptr_t packed, int64_t size) {
    if (!fits(size)) return -1;
    sqlite3 *db = begin(0);
    if (!db) return -1;
    int done = run(db, "SELECT 1 FROM head_v1 WHERE id=1 AND archive=?1", 1, (struct value[]){{packed, size}}) == 1 &&
               sqlite3_exec(db, "DELETE FROM session_v1;DELETE FROM ticket_v1", NULL, NULL, NULL) == SQLITE_OK;
    return finish(db, done ? 1 : -1);
}
