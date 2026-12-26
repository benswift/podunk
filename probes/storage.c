#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

int64_t pds_create(uintptr_t, int64_t, uintptr_t, int64_t, int64_t);
int64_t pds_replace(uintptr_t, int64_t, uintptr_t, int64_t, uintptr_t, int64_t);
int64_t pds_bound(int64_t);
int64_t pds_event(int64_t, uintptr_t, int64_t);
int64_t pds_read(uintptr_t, int64_t);

int64_t pds_clear_grants(uintptr_t, int64_t);
int64_t pds_active(void);
int64_t pds_activate(uintptr_t, int64_t);
int64_t pds_deactivate(void);
int64_t pds_ticket(int64_t, uintptr_t, int64_t, uintptr_t, int64_t, int64_t, int64_t);
int64_t pds_session(int64_t, uintptr_t, int64_t, int64_t, int64_t, int64_t);
int64_t pds_allow(int64_t, int64_t);

// Whether an event has this kind and body, after its 24-byte time.
static int holds(int64_t seq, const char *kind, const char *body) {
    char row[64], expected[64];
    int size = snprintf(expected, sizeof expected, "%-11s%s", kind, body);
    return pds_event(seq, 0, 0) == 24 + size && pds_event(seq, (uintptr_t)row, 24 + size) == 24 + size &&
           memcmp(row + 24, expected, size) == 0;
}

int main(void) {
    uintptr_t initial = (uintptr_t)"one", next = (uintptr_t)"two", event = (uintptr_t)"event";
    uintptr_t commit = (uintptr_t)"commit";
    char buf[3];
    unsigned char hashes[96] = {0};
    uintptr_t login = (uintptr_t)hashes, reader = login + 32, renewer = login + 64;
    // Only pds_create makes the file.
    assert(pds_session(0, login, 32, 100, 0, 0) == -1 && pds_read(0, 0) == -1);
    assert(pds_replace(initial, 3, next, 3, event, 5) == -1);
    assert(access("repo.sqlite", F_OK) != 0);
    // An account starts with an identity event, an account event and its commit.
    int64_t first = 1766000000000000;
    assert(pds_create(initial, 3, commit, 6, first) == 1);
    // The rows that come with the tables are no session.
    assert(pds_session(0, login, 32, 100, 0, 0) == 0);
    assert(pds_create(next, 3, commit, 6, first + 10) == 0);
    assert(pds_bound(0) == first && pds_bound(1) == first + 2);
    assert(holds(first, "identity", "") && holds(first + 1, "active", ""));
    assert(holds(first + 2, "sync", "commit"));
    assert(pds_replace(initial, 3, next, 3, event, 5) == 1);
    assert(pds_replace(initial, 3, initial, 3, event, 5) == 0);
    // The event is stored with the head that it announces.
    assert(pds_bound(1) == first + 3 && holds(first + 3, "commit", "event"));
    assert(pds_event(first + 4, 0, 0) < 0);
    assert(pds_read(0, 0) == 3);
    assert(pds_read((uintptr_t)buf, 2) < 0);
    assert(pds_read((uintptr_t)buf, 3) == 3);
    assert(memcmp(buf, "two", 3) == 0);
    unsigned char digest[32] = {0};
    uintptr_t key = (uintptr_t)digest;
    assert(pds_ticket(2, key, 32, initial, 3, 100, 105) == 1);
    assert(pds_ticket(2, key, 32, next, 3, 100, 110) == 0);
    assert(pds_clear_grants(initial, 3) == -1);
    assert(pds_ticket(0, key, 32, (uintptr_t)buf, 3, 104, 0) == 3);
    assert(memcmp(buf, "one", 3) == 0);
    assert(pds_ticket(1, key, 32, (uintptr_t)buf, 3, 105, 0) == 0);
    assert(pds_ticket(2, key, 32, next, 3, 105, 120) == 1);
    assert(pds_ticket(1, key, 32, (uintptr_t)buf, 3, 105, 0) == 3);
    assert(pds_ticket(1, key, 32, (uintptr_t)buf, 3, 105, 0) == 0);
    assert(pds_ticket(2, key, 32, next, 3, 105, 120) == 1);
    unsigned char peer_digest[32] = {1};
    uintptr_t peer = (uintptr_t)peer_digest;
    assert(pds_ticket(2, peer, 32, next, 3, 105, 115) == 1);
    assert(pds_ticket(3, key, 32, initial, 3, 105, 0) == 0);
    assert(pds_ticket(3, peer, 32, next, 3, 115, 0) == 0);
    assert(pds_ticket(3, key, 32, next, 3, 115, 0) == 2);
    assert(pds_ticket(3, key, 32, next, 3, 115, 0) == 0);
    assert(pds_ticket(2, key, 32, next, 3, 115, 120) == 1);
    assert(pds_clear_grants(next, 3) == 1);
    assert(pds_ticket(0, key, 32, (uintptr_t)buf, 3, 116, 0) == 0);
    assert(pds_ticket(2, key, 32, next, 3, 116, 120) == 1);
    // A login has the digests of an access token and a refresh token.
    memset(hashes, 3, 32), memset(hashes + 32, 4, 32), memset(hashes + 64, 5, 32);
    assert(pds_session(2, login, 96, 100, 110, 200) == 1);
    assert(pds_session(0, login, 32, 100, 0, 0) == 0 && pds_session(0, renewer, 32, 100, 0, 0) == 0);
    assert(pds_session(0, reader, 32, 109, 0, 0) == 1 && pds_session(0, reader, 32, 110, 0, 0) == 0);
    // A refresh replaces both, once.
    memset(hashes, 5, 32), memset(hashes + 32, 6, 32), memset(hashes + 64, 7, 32);
    assert(pds_session(3, login, 96, 200, 210, 300) == 0);
    assert(pds_session(3, login, 96, 199, 210, 300) == 1 && pds_session(3, login, 96, 199, 210, 300) == 0);
    assert(pds_session(0, reader, 32, 200, 0, 0) == 1);
    assert(pds_session(1, renewer, 32, 200, 0, 0) == 1 && pds_session(1, renewer, 32, 200, 0, 0) == 0);
    assert(pds_session(0, reader, 32, 200, 0, 0) == 0);
    assert(pds_session(2, login, 96, 200, 210, 300) == 1);
    assert(pds_allow(9, 2) == 1 && pds_allow(9, 2) == 1 && pds_allow(9, 2) == 0 && pds_allow(8, 2) == 1);
    // Deactivation drops the sessions, the tickets and the events, and a second
    // one does nothing.
    assert(pds_deactivate() >= 0 && pds_deactivate() == 0 && pds_active() == 0);
    assert(pds_session(0, reader, 32, 200, 0, 0) == 0);
    assert(pds_bound(0) == first + 4 && pds_bound(1) == first + 4 && holds(first + 4, "deactivated", ""));
    assert(pds_ticket(2, key, 32, next, 3, 105, 120) == 0);
    assert(pds_replace(next, 3, initial, 3, event, 5) == 0);
    assert(pds_activate(commit, 6) > 0 && pds_activate(commit, 6) == 0 && pds_active() == 1);
    assert(pds_bound(1) == first + 6 && holds(first + 5, "active", "") && holds(first + 6, "sync", "commit"));
    assert(pds_ticket(0, key, 32, (uintptr_t)buf, 3, 106, 0) == 0);
    // Without its file, the store fails and doesn't start again from nothing.
    assert(unlink("repo.sqlite") == 0);
    assert(pds_read(0, 0) == -1 && pds_active() == -1);
    assert(access("repo.sqlite", F_OK) != 0);
    return 0;
}
