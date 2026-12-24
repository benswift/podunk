// Used only by the live tests: SQL on a server's database, and pauses.
#include <sqlite3.h>
#include <stdint.h>
#include <string.h>
#include <time.h>

int64_t test_open(uintptr_t name) {
    sqlite3 *db = NULL;
    if (sqlite3_open_v2((const char *)name, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE,
                        NULL) != SQLITE_OK ||
        sqlite3_busy_timeout(db, 5000) != SQLITE_OK) {
        sqlite3_close(db);
        return 0;
    }
    return (int64_t)(uintptr_t)db;
}

int64_t test_close(int64_t handle) {
    return sqlite3_close((sqlite3 *)(uintptr_t)handle);
}

static int append(char *out, int64_t capacity, int64_t *used, const void *data, int64_t size) {
    if (size > capacity - *used) return 0;
    if (size) memcpy(out + *used, data, (size_t)size);
    *used += size;
    return 1;
}

// Run every statement. The columns of each row are separated by "|" and the
// rows by a newline. Returns the length written, or -1.
int64_t test_sql(int64_t handle, uintptr_t text, uintptr_t buffer, int64_t capacity) {
    sqlite3 *db = (sqlite3 *)(uintptr_t)handle;
    const char *rest = (const char *)text;
    char *out = (char *)buffer;
    int64_t used = 0, rows = 0;
    while (*rest) {
        sqlite3_stmt *query = NULL;
        if (sqlite3_prepare_v2(db, rest, -1, &query, &rest) != SQLITE_OK) return -1;
        if (!query) break;
        int status;
        while ((status = sqlite3_step(query)) == SQLITE_ROW) {
            int fits = !rows++ || append(out, capacity, &used, "\n", 1);
            for (int i = 0; fits && i < sqlite3_column_count(query); i++) {
                const void *value = sqlite3_column_blob(query, i);
                fits = (!i || append(out, capacity, &used, "|", 1)) &&
                       append(out, capacity, &used, value, sqlite3_column_bytes(query, i));
            }
            if (!fits) break;
        }
        int done = sqlite3_finalize(query);
        if (status != SQLITE_DONE || done != SQLITE_OK) return -1;
    }
    return used;
}

int64_t test_pause(int64_t milliseconds) {
    struct timespec left = {milliseconds / 1000, milliseconds % 1000 * 1000000};
    return nanosleep(&left, NULL);
}
