#include <assert.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>

int64_t pds_create(uintptr_t, int64_t, int64_t);
int64_t pds_replace(uintptr_t, int64_t, uintptr_t, int64_t, uintptr_t, int64_t);
int64_t pds_event_kind(int64_t);
int64_t pds_bound(int64_t);
int64_t pds_commit_event(int64_t, uintptr_t, int64_t);
int64_t pds_read(uintptr_t, int64_t);

int64_t pds_clear_grants(uintptr_t, int64_t);
int64_t pds_active(int64_t);
int64_t pds_ticket(int64_t, uintptr_t, int64_t, uintptr_t, int64_t, int64_t, int64_t);

int main(void) {
    uintptr_t initial = (uintptr_t)"one", next = (uintptr_t)"two", event = (uintptr_t)"event";
    char buf[3];
    // A new history has an identity event, an account event and the head.
    int64_t first = 1766000000000000;
    assert(pds_replace(initial, 3, next, 3, event, 5) == 0);
    assert(pds_create(initial, 3, first) == 1);
    assert(pds_create(next, 3, first + 10) == 0);
    assert(pds_bound(0) == first && pds_bound(1) == first + 2);
    assert(pds_event_kind(first) == 3 && pds_event_kind(first + 1) == 2);
    assert(pds_event_kind(first + 2) == 0);
    assert(pds_replace(initial, 3, next, 3, event, 5) == 1);
    assert(pds_replace(initial, 3, initial, 3, event, 5) == 0);
    assert(pds_bound(1) == first + 3);
    assert(pds_read(0, 0) == 3);
    assert(pds_read((uintptr_t)buf, 2) < 0);
    assert(pds_read((uintptr_t)buf, 3) == 3);
    assert(memcmp(buf, "two", 3) == 0);
    // The event is stored with the head that it announces, after a timestamp.
    char stamped[29];
    int64_t latest = pds_bound(1);
    assert(pds_commit_event(latest, (uintptr_t)stamped, 29) == 29);
    assert(memcmp(stamped + 24, "event", 5) == 0);
    assert(pds_commit_event(latest - 1, 0, 0) == 0);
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
    assert(pds_active(2) == 0);
    assert(pds_ticket(2, key, 32, next, 3, 105, 120) == 0);
    assert(pds_active(1) == 1);
    assert(pds_ticket(0, key, 32, (uintptr_t)buf, 3, 106, 0) == 0);
    // Without its file, the store fails and doesn't start again from nothing.
    assert(unlink("repo.sqlite") == 0);
    assert(pds_read(0, 0) == -1 && pds_active(0) == -1);
    assert(access("repo.sqlite", F_OK) != 0);
    return 0;
}
