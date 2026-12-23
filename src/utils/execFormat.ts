import { closeSync, openSync, readSync } from "node:fs";

/**
 * Classification of an executable file before we spawn it.
 *
 * glibc's execvp (which Node/libuv inherit) falls back to running a file
 * through /bin/sh when execve rejects it with ENOEXEC — that is, for any
 * executable file that is neither an ELF binary nor a shebang script. This
 * tool refuses to rely on that implicit shell: callers classify first and
 * reject "unknown". Note that a *shebang* script is deliberately accepted:
 * it is executed by the interpreter named in its shebang (commonly a shell),
 * which is explicit, intended behavior — what is refused is the hidden
 * fallback for files with no recognized format.
 */
export type ExecFormat = "elf" | "shebang" | "unknown";

export function executableFormat(path: string): ExecFormat {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const buf = Buffer.alloc(4);
    const n = readSync(fd, buf, 0, 4, 0);
    if (n >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return "elf";
    if (n >= 2 && buf[0] === 0x23 && buf[1] === 0x21) return "shebang"; // "#!"
    return "unknown";
  } catch {
    return "unknown";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
