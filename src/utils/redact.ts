const MARK = "[REDACTED]";

const TOKEN_PATTERNS: RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

/**
 * Best-effort, pattern-based redaction. It cannot recognise every secret, and it
 * cannot recognise transformed ones (base64, split across lines, and so on).
 */
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function redact(text: string, extraValues: readonly string[] = [], extraKeys: readonly string[] = []): string {
  let out = text;
  // Longest first, so a value that contains another is removed whole.
  for (const value of [...extraValues].sort((a, b) => b.length - a.length)) {
    if (value) out = out.split(value).join(MARK);
  }
  out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, MARK);
  out = out.replace(/^[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/, MARK);
  for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, MARK);
  out = out.replace(/(\bbearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${MARK}`);
  out = out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:)[^\s/@]+@/gi, `$1${MARK}@`);
  out = out.replace(
    /((?:api[_-]?key|access[_-]?key|secret|token|password|passwd)[A-Za-z0-9_]*["']?\s*[=:]\s*["']?)(?!\[REDACTED\])[^\s"',;]{6,}/gi,
    `$1${MARK}`,
  );
  // Variable names the config explicitly passes through are secret by declaration:
  // redact their assignments at any value length (a bare short value cannot be matched
  // without masking ordinary output; that residual case is documented).
  if (extraKeys.length > 0) {
    const keys = extraKeys.map(escapeRe).join("|");
    out = out.replace(
      new RegExp(`((?:${keys})[A-Za-z0-9_]*["']?\\s*[=:]\\s*["']?)(?!\\[REDACTED\\])[^\\s"',;]{1,}`, "gi"),
      `$1${MARK}`,
    );
  }
  return out;
}
