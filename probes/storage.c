#include <assert.h>
#include <stdint.h>
#include <string.h>

int64_t pds_store(uintptr_t, int64_t, uintptr_t, int64_t);
int64_t pds_read(uintptr_t, int64_t);

int main(void) {
    uintptr_t initial = (uintptr_t)"one", next = (uintptr_t)"two";
    char buf[3];
    assert(pds_store(0, 0, initial, 3) == 1);
    assert(pds_store(0, 0, next, 3) == 0);
    assert(pds_store(initial, 3, next, 3) == 1);
    assert(pds_store(initial, 3, initial, 3) == 0);
    assert(pds_read(0, 0) == 3);
    assert(pds_read((uintptr_t)buf, 2) < 0);
    assert(pds_read((uintptr_t)buf, 3) == 3);
    assert(memcmp(buf, "two", 3) == 0);
    return 0;
}
