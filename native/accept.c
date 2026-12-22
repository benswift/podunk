// Single listener, single foreground consumer. Only the runtime owns sockets.
// The worker waits in accept while Cinch services the WebSocket.
#include <pthread.h>
#include <stdint.h>

extern int64_t cinch_net_tcp_accept(int64_t);
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_t worker;
static int64_t listener, pending;
static int running;

static void *accept_one(void *unused) {
    (void)unused;
    int64_t sock = cinch_net_tcp_accept(listener);
    pthread_mutex_lock(&lock);
    pending = sock;
    pthread_mutex_unlock(&lock);
    return NULL;
}

// A zero result means the worker is still waiting. Negative means failure.
int64_t pds_accept(int64_t handle, int64_t wait) {
    if (!running) {
        if (wait) return cinch_net_tcp_accept(handle);
        listener = handle;
        pending = 0;
        if (pthread_create(&worker, NULL, accept_one, NULL)) return -1;
        running = 1;
    }
    if (!wait) {
        pthread_mutex_lock(&lock);
        int ready = pending != 0;
        pthread_mutex_unlock(&lock);
        if (!ready) return 0;
    }
    if (pthread_join(worker, NULL)) return -1;
    running = 0;
    return pending;
}
