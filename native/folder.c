// Cinch's library doesn't say who owns a folder.
#include <stdint.h>
#include <sys/stat.h>
#include <unistd.h>

// Whether the working directory belongs to this user and nobody else can use it.
int64_t pds_private_folder(void) {
    struct stat folder;
    return stat(".", &folder) == 0 && folder.st_uid == geteuid() && !(folder.st_mode & 077);
}
