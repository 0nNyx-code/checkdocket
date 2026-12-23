import { readdirSync, readFileSync } from "node:fs";

/**
 * Best-effort descendant tracking on Linux.
 *
 * The process-group kill in run.ts misses processes that create their own
 * session (setsid) while the check runs. This tracker polls /proc and records
 * every descendant of the check process as a (pid, starttime) pair, so the
 * recorded set can be killed later. starttime guards against PID reuse.
 *
 * Residual races (documented, not fixed): a descendant forked between two
 * scans may be missed. Non-Linux platforms: no-op.
 */
export class ProcessTreeTracker {
  private readonly recorded = new Map<number, string>();
  private timer: NodeJS.Timeout | undefined;

  private rootPid: number;

  constructor(rootPid: number) {
    this.rootPid = rootPid;
  }

  setRoot(pid: number | undefined): void {
    if (pid !== undefined && pid > 0) this.rootPid = pid;
  }

  start(): void {
    if (process.platform !== "linux") return;
    this.scan();
    this.timer = setInterval(() => this.scan(), 100);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Parses "pid (comm) state ppid ...": fields after the last ")". starttime is field 22. */
  private static parse(stat: string): { ppid: number; starttime: string } | null {
    const end = stat.lastIndexOf(")");
    if (end < 0) return null;
    const fields = stat.slice(end + 2).split(" ");
    return { ppid: Number(fields[1]), starttime: fields[19] ?? "" };
  }

  private static info(pid: number): { ppid: number; starttime: string } | null {
    try {
      return ProcessTreeTracker.parse(readFileSync(`/proc/${pid}/stat`, "utf8"));
    } catch {
      return null;
    }
  }

  private scan(): void {
    let pids: number[];
    try {
      pids = readdirSync("/proc")
        .filter((name) => /^\d+$/.test(name))
        .map(Number);
    } catch {
      return;
    }
    const parents = new Map<number, number[]>();
    for (const pid of pids) {
      const info = ProcessTreeTracker.info(pid);
      if (!info) continue;
      const list = parents.get(info.ppid);
      if (list) list.push(pid);
      else parents.set(info.ppid, [pid]);
    }
    const queue = [this.rootPid];
    while (queue.length > 0) {
      const pid = queue.pop();
      if (pid === undefined) continue;
      for (const child of parents.get(pid) ?? []) {
        // Record new descendants, but ALWAYS keep traversing: an already
        // recorded process may have spawned children since the last scan.
        if (!this.recorded.has(child)) {
          const info = ProcessTreeTracker.info(child);
          if (info) this.recorded.set(child, info.starttime);
        }
        queue.push(child);
      }
    }
  }

  /** SIGKILL every recorded descendant that is still the same process. */
  killAll(): void {
    if (process.platform !== "linux") return;
    for (const [pid, starttime] of this.recorded) {
      const info = ProcessTreeTracker.info(pid);
      if (info && info.starttime === starttime) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Already gone.
        }
      }
    }
  }
}
