import { closeSync, openSync, readSync, statSync } from "node:fs";

/**
 * Classification of an executable file before we spawn it.
 *
 * glibc's execvp (which Node/libuv inherit) falls back to running a file
 * through /bin/sh when execve rejects it with ENOEXEC — that is, for any
 * executable file that is neither a valid ELF binary nor a shebang script.
 * This tool refuses to rely on that implicit shell: callers classify first
 * and reject "unknown". Note that a *shebang* script is deliberately
 * accepted: it is executed by the interpreter named in its shebang (commonly
 * a shell), which is explicit, intended behavior — what is refused is the
 * hidden fallback for files with no recognized format.
 *
 * R1-1 (phase 3.4 review): the magic bytes alone are NOT enough. A file that
 * carries the ELF magic but is not a valid executable for this host (truncated
 * header, wrong architecture, corrupted) makes execve fail with ENOEXEC, and
 * glibc's execvp would then hand the raw file contents to /bin/sh. The
 * supervised execution path closes this at the kernel level (the supervisor
 * uses fexecve on a validated descriptor, which never falls back); the
 * unsupervised path can only pre-validate, so the validation below checks the
 * ELF header properly (class, version, type, machine vs. host architecture)
 * instead of trusting the magic. Pre-spawn validation is NOT atomic execution
 * verification — see docs/trust-boundary.md (R1-2).
 */
export type ExecFormat = "elf" | "shebang" | "unknown";

/** e_machine values per Node's process.arch (EM_* from elf.h). */
const HOST_ELF_MACHINE: Record<string, number[]> = {
  x64: [0x3e], // EM_X86_64
  arm64: [0xb7], // EM_AARCH64
  arm: [0x28], // EM_ARM
  ia32: [0x03], // EM_386
  ppc64: [0x15], // EM_PPC64
  s390x: [0x16], // EM_S390
  riscv64: [0xf3], // EM_RISCV
  loong64: [0xfc], // EM_LOONGARCH
};

const ELF_MIN_SIZE = 52; // smallest ELF header (ELF32); ELF64 needs 64

/** Magic-only classification, kept for callers that only need the coarse class. */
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

export interface ExecValidation {
  ok: boolean;
  format: ExecFormat;
  /** Human-readable reason when ok is false; safe to surface in receipts. */
  reason?: string;
}

/**
 * Full pre-spawn validation of a candidate executable.
 *
 * - ELF: magic + e_ident class/version + e_type (EXEC/DYN) + e_machine must
 *   match the host architecture when that mapping is known, and the file must
 *   be large enough for the declared header. Wrong-arch, truncated and
 *   corrupted "ELF" files are rejected here instead of reaching execve (where
 *   ENOEXEC would trigger the shell fallback on the unsupervised path).
 * - shebang: "#!" must be followed by a non-empty interpreter token.
 * - everything else (including empty files and unreadable paths): unknown.
 *
 * The file is read through a single descriptor, but note the spawn later
 * re-opens by path: validation and execution are not atomic (R1-2).
 */
export function validateExecutable(path: string): ExecValidation {
  let fd: number | undefined;
  try {
    const size = statSync(path).size;
    fd = openSync(path, "r");
    const buf = Buffer.alloc(Math.min(Math.max(size, 1), 512));
    let n = 0;
    while (n < buf.length) {
      const r = readSync(fd, buf, n, buf.length - n, n);
      if (r <= 0) break;
      n += r;
    }
    if (n >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
      const elf64 = buf[4] === 2;
      if (buf[4] !== 1 && buf[4] !== 2)
        return { ok: false, format: "elf", reason: `ELF class byte ${buf[4]} is invalid` };
      if (buf[6] !== 1) return { ok: false, format: "elf", reason: `ELF version byte ${buf[6]} is invalid` };
      const eType = buf.readUInt16LE(16);
      const eMachine = buf.readUInt16LE(18);
      const headerSize = elf64 ? 64 : ELF_MIN_SIZE;
      if (eType !== 2 && eType !== 3)
        return { ok: false, format: "elf", reason: `ELF e_type ${eType} is not ET_EXEC or ET_DYN` };
      if (size < headerSize)
        return {
          ok: false,
          format: "elf",
          reason: `file is ${size} bytes, too small for an ELF${elf64 ? "64" : "32"} header`,
        };
      const expected = HOST_ELF_MACHINE[process.arch];
      if (expected && !expected.includes(eMachine))
        return {
          ok: false,
          format: "elf",
          reason: `ELF e_machine ${eMachine} does not match host architecture ${process.arch} (expected ${expected
            .map((m) => `0x${m.toString(16)}`)
            .join("/")})`,
        };
      return { ok: true, format: "elf" };
    }
    if (n >= 2 && buf[0] === 0x23 && buf[1] === 0x21) {
      // "#!" followed by an optional leading dash (single-optional-argument
      // convention, e.g. "#!-env python"), whitespace, then a non-empty token.
      let i = 2;
      if (buf[i] === 0x2d) i += 1;
      while (i < n && (buf[i] === 0x20 || buf[i] === 0x09)) i += 1;
      if (i >= n) return { ok: false, format: "shebang", reason: "shebang has no interpreter" };
      return { ok: true, format: "shebang" };
    }
    return { ok: false, format: "unknown" };
  } catch {
    return { ok: false, format: "unknown" };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
