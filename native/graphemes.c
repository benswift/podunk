#include <stdint.h>
#include <unicode/ubrk.h>
#include <unicode/utext.h>

// Use ICU's root locale for extended grapheme cluster boundaries.
int64_t pds_graphemes(uintptr_t data, int64_t size) {
    if (size < 0 || size > INT32_MAX) return -1;
    if (!size) return 0;
    UErrorCode status = U_ZERO_ERROR;
    UText text = UTEXT_INITIALIZER;
    utext_openUTF8(&text, (const char *)data, size, &status);
    UBreakIterator *it = ubrk_open(UBRK_CHARACTER, "root", NULL, 0, &status);
    int64_t count = -1;
    if (U_SUCCESS(status)) {
        ubrk_setUText(it, &text, &status);
        if (U_SUCCESS(status)) {
            count = 0;
            ubrk_first(it);
            while (ubrk_next(it) != UBRK_DONE) count++;
        }
    }
    ubrk_close(it);
    utext_close(&text);
    return count;
}
