#include <string.h>
#include <openssl/crypto.h>
#include <sqlite3.h>
#include <stdint.h>
#include <stdio.h>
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
        sqlite3_exec(db, "PRAGMA synchronous=FULL;"
                         "CREATE TABLE IF NOT EXISTS head_v1("
                         "id INTEGER PRIMARY KEY CHECK(id=1), archive BLOB NOT NULL)",
                     NULL, NULL, NULL) == SQLITE_OK)
        return db;
    sqlite3_close(db);
    return NULL;
}

// A single conditional statement is the complete transaction. The caller
// supplies the exact bytes it verified, preventing lost updates.
int64_t pds_store(uintptr_t previous, int64_t size, uintptr_t data, int64_t length) {
    if (length <= 0 || length > 4194304 || size < 0 || size > 4194304) return -1;
    sqlite3 *db = open_store();
    if (!db) return -1;
    sqlite3_stmt *stmt = NULL;
    const char *sql = size ? "UPDATE head_v1 SET archive=?1 WHERE id=1 AND archive=?2"
                           : "INSERT OR IGNORE INTO head_v1 VALUES(1,?1)";
    int64_t status = -1;
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) == SQLITE_OK &&
        sqlite3_bind_blob(stmt, 1, (void *)data, length, SQLITE_STATIC) == SQLITE_OK &&
        (!size || sqlite3_bind_blob(stmt, 2, (void *)previous, size, SQLITE_STATIC) == SQLITE_OK) &&
        sqlite3_step(stmt) == SQLITE_DONE)
        status = sqlite3_changes(db);
    if (sqlite3_finalize(stmt) != SQLITE_OK) status = -1;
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

int64_t pds_clock(int64_t unused) {
    (void)unused;
    struct timespec t;
    if (clock_gettime(CLOCK_REALTIME, &t)) return -1;
    return (int64_t)t.tv_sec * 1000000 + t.tv_nsec / 1000;
}

int64_t pds_authorised(uintptr_t data, int64_t n) {
    if (n != 71 || memcmp((void *)data, "Bearer ", 7)) return 0;
    FILE *f = fopen("access.token", "r");
    if (!f) return 0;
    unsigned char expected[66];
    size_t len = fread(expected, 1, sizeof(expected), f);
    fclose(f);
    int ok = len == 65 && expected[64] == '\n' &&
             CRYPTO_memcmp(expected, (unsigned char *)data + 7, 64) == 0;
    OPENSSL_cleanse(expected, sizeof(expected));
    return ok;
}
