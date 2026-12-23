/*
 * cd-supervisor - minimal subreaper launcher for checkdocket.
 *
 * SPDX-License-Identifier: Apache-2.0
 *
 * Runs one command as a child in its own process group, with this process
 * marked PR_SET_CHILD_SUBREAPER so that orphaned descendants of the command
 * (setsid sessions, double-fork daemons) are reparented HERE instead of to
 * init. When the command exits, every process reparented to us is a descendant
 * of the command by construction; we SIGKILL and reap exactly those, then exit
 * with the command's status (128+signal if it was signalled).
 *
 * Attribution is by parent pid only - no name matching, no session-wide kills.
 *
 * Usage: cd-supervisor [--timeout-ms N] [--] <executable> [args...]
 *
 * --timeout-ms N is a backstop: if the verifier that spawned us is dead (or
 * simply never signals us), we terminate the command ourselves at N ms (+2 s
 * margin so the verifier's own timer wins the race in the normal case), sweep,
 * and exit 124. Without it a SIGKILLed verifier would leave a runaway check
 * running indefinitely.
 *
 * Signals: SIGTERM, SIGINT, SIGHUP and SIGQUIT are caught and handled like a
 * termination request (forward to the command's group, escalate, sweep, exit).
 * Uncatchable termination (SIGKILL, and crashes) cannot be handled: the sweep
 * and backstop die with us. Callers must not promise cleanup in that case —
 * the verifier records run.supervisor-killed when it observes this.
 *
 * Exit:  command's exit code; 128+signal if signalled; 124 backstop timeout
 *        (we killed the command ourselves at the timeout); 2 usage; 70 internal.
 */
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#ifndef PR_SET_CHILD_SUBREAPER
#define PR_SET_CHILD_SUBREAPER 36
#endif

static volatile sig_atomic_t got_signal = 0;
static pid_t child_pgid = -1;

static void on_signal(int sig) {
  (void)sig;
  got_signal = 1;
  if (child_pgid > 0) kill(-child_pgid, SIGTERM);
}

/* Field 4 (ppid) of /proc/<pid>/stat, after the comm field which may contain
 * spaces and parentheses: parse from the LAST ')' onward. The first field
 * after ") " is the single-character state, then ppid. Returns < 0 on error. */
static long stat_ppid(int pid) {
  char path[64], buf[2048];
  snprintf(path, sizeof path, "/proc/%d/stat", pid);
  FILE *f = fopen(path, "r");
  if (!f) return -1;
  size_t n = fread(buf, 1, sizeof buf - 1, f);
  buf[n] = 0;
  fclose(f);
  char *rp = strrchr(buf, ')');
  if (!rp) return -1;
  char state;
  long ppid = -1;
  if (sscanf(rp + 2, " %c %ld", &state, &ppid) != 2) return -1;
  return ppid;
}

/* Kill and reap every process reparented to us. Each is necessarily a
 * descendant of the command we ran. Loops because killing a reparented
 * process can reparent its own children to us. */
static void sweep(void) {
  for (int round = 0; round < 16; round++) {
    int found = 0;
    DIR *dir = opendir("/proc");
    if (!dir) break;
    struct dirent *e;
    while ((e = readdir(dir)) != NULL) {
      char *endp;
      long pid = strtol(e->d_name, &endp, 10);
      if (*endp != 0 || pid <= 0) continue;
      if (stat_ppid((int)pid) != (long)getpid()) continue;
      if (kill((int)pid, SIGKILL) == 0 || errno == ESRCH) found = 1;
    }
    closedir(dir);
    while (waitpid(-1, NULL, WNOHANG) > 0) found = 1;
    if (!found) break;
    struct timespec ts = {0, 20 * 1000 * 1000};
    nanosleep(&ts, NULL);
  }
}

int main(int argc, char **argv) {
  long timeout_ms = -1;
  int start = 1;
  if (argc > start && strcmp(argv[start], "--timeout-ms") == 0) {
    if (argc <= start + 1) {
      fprintf(stderr, "cd-supervisor: --timeout-ms needs a value\n");
      return 2;
    }
    char *end;
    timeout_ms = strtol(argv[start + 1], &end, 10);
    if (*end != 0 || timeout_ms < 0) {
      fprintf(stderr, "cd-supervisor: invalid --timeout-ms\n");
      return 2;
    }
    start += 2;
  }
  if (argc > start && strcmp(argv[start], "--") == 0) start++;
  if (start >= argc) {
    fprintf(stderr, "usage: cd-supervisor [--timeout-ms N] [--] <executable> [args...]\n");
    return 2;
  }

  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_handler = on_signal;
  sigaction(SIGTERM, &sa, NULL);
  sigaction(SIGINT, &sa, NULL);
  sigaction(SIGHUP, &sa, NULL);
  sigaction(SIGQUIT, &sa, NULL);

  if (prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) != 0) {
    /* Not fatal: without subreaper support the sweep simply finds nothing and
     * behaviour degrades to the previous process-group-only cleanup. */
    fprintf(stderr, "cd-supervisor: warning: PR_SET_CHILD_SUBREAPER unavailable: %s\n", strerror(errno));
  }

  pid_t pid = fork();
  if (pid < 0) {
    perror("cd-supervisor: fork");
    return 70;
  }
  if (pid == 0) {
    setpgid(0, 0); /* own process group, pgid == our pid */
    execvp(argv[start], argv + start);
    fprintf(stderr, "cd-supervisor: exec %s: %s\n", argv[start], strerror(errno));
    _exit(127);
  }
  child_pgid = pid;

  int status = 0;
  struct timespec signal_seen = {0, 0};
  int have_signal_seen = 0;
  int escalated = 0;
  int backstop = 0;
  struct timespec t_start;
  clock_gettime(CLOCK_MONOTONIC, &t_start);
  for (;;) {
    pid_t w = waitpid(pid, &status, WNOHANG);
    if (w == pid) break;
    if (timeout_ms >= 0 && !backstop && !got_signal) {
      struct timespec now;
      clock_gettime(CLOCK_MONOTONIC, &now);
      double elapsed = (now.tv_sec - t_start.tv_sec) + 1e-9 * (now.tv_nsec - t_start.tv_nsec);
      if (elapsed * 1000.0 > (double)timeout_ms + 2000.0) {
        /* The verifier is gone or stuck: enforce the limit ourselves. */
        backstop = 1;
        kill(-child_pgid, SIGKILL);
        continue;
      }
    }
    if (w < 0 && errno != EINTR) {
      perror("cd-supervisor: waitpid");
      return 70;
    }
    if (got_signal) {
      struct timespec now;
      clock_gettime(CLOCK_MONOTONIC, &now);
      if (!have_signal_seen) {
        signal_seen = now;
        have_signal_seen = 1;
      } else if (!escalated) {
        double elapsed = (now.tv_sec - signal_seen.tv_sec) + 1e-9 * (now.tv_nsec - signal_seen.tv_nsec);
        if (elapsed > 0.8) {
          kill(-child_pgid, SIGKILL); /* the command ignored SIGTERM */
          escalated = 1;
        }
      }
    }
    struct timespec ts = {0, 10 * 1000 * 1000};
    nanosleep(&ts, NULL);
  }

  sweep();

  if (backstop) return 124; /* we terminated the command at the timeout */
  if (WIFEXITED(status)) return WEXITSTATUS(status);
  if (WIFSIGNALED(status)) return 128 + WTERMSIG(status);
  return 70;
}
