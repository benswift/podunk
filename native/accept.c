// One listener and one caller. Only the runtime owns sockets. While someone
// follows the events, a worker thread accepts the next connection, so that
// the caller can stop waiting for it.
#define _GNU_SOURCE
#include <pthread.h>
#include <stdint.h>
#include <time.h>

extern int64_t cinch_net_tcp_accept(int64_t);
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t arrived = PTHREAD_COND_INITIALIZER;
static pthread_t worker;
static int64_t listener, pending;
static int running;

static void *accept_one(void *unused) {
    (void)unused;
    int64_t sock = cinch_net_tcp_accept(listener);
    pthread_mutex_lock(&lock);
    pending = sock;
    pthread_cond_signal(&arrived);
    pthread_mutex_unlock(&lock);
    return NULL;
}

// Wait up to this many milliseconds for a connection, or for ever if the
// number is negative. Zero means that none came. Negative means failure.
int64_t pds_accept(int64_t handle, int64_t millis) {
    if (!running) {
        if (millis < 0) return cinch_net_tcp_accept(handle);
        listener = handle;
        pending = 0;
        if (pthread_create(&worker, NULL, accept_one, NULL)) return -1;
        running = 1;
    }
    if (millis >= 0) {
        struct timespec until;
        clock_gettime(CLOCK_MONOTONIC, &until);
        until.tv_nsec += millis % 1000 * 1000000;
        until.tv_sec += millis / 1000 + until.tv_nsec / 1000000000;
        until.tv_nsec %= 1000000000;
        pthread_mutex_lock(&lock);
        int late = 0;
        while (!pending && !late)
            late = pthread_cond_clockwait(&arrived, &lock, CLOCK_MONOTONIC, &until);
        int ready = pending != 0;
        pthread_mutex_unlock(&lock);
        if (!ready) return 0;
    }
    if (pthread_join(worker, NULL)) return -1;
    running = 0;
    return pending;
}
