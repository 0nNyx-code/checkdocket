/** Terminal capabilities and text that is safe to print. */

export interface Style {
  color: boolean;
  unicode: boolean;
}

/** NO_COLOR wins over FORCE_COLOR; otherwise colour only goes to a terminal. */
export function detectStyle(isTty: boolean, env: NodeJS.ProcessEnv = process.env): Style {
  const forced = env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0" && env.FORCE_COLOR !== "false";
  const color = env.NO_COLOR ? false : forced || (isTty && env.TERM !== "dumb");
  const locale = env.LC_ALL || env.LC_CTYPE || env.LANG || "";
  // An unset locale is common in containers and on Windows, where UTF-8 works anyway.
  const unicode = env.TERM !== "dumb" && env.TERM !== "linux" && (locale === "" || /utf-?8/i.test(locale));
  return { color, unicode };
}

/** Paths, reasons and refs come from the change under review: no escapes, controls or bidi overrides. */
export function safeText(text: string): string {
  return (
    text
      .replace(/[\r\n\t]+/g, " ")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
      .replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "")
  );
}

const isWide = (cp: number) =>
  (cp >= 0x1100 && cp <= 0x115f) ||
  (cp >= 0x2e80 && cp <= 0xa4cf) ||
  (cp >= 0xac00 && cp <= 0xd7a3) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0xfe30 && cp <= 0xfe6f) ||
  (cp >= 0xff00 && cp <= 0xff60) ||
  (cp >= 0xffe0 && cp <= 0xffe6) ||
  (cp >= 0x1f300 && cp <= 0x1faff) ||
  (cp >= 0x20000 && cp <= 0x3fffd);

const charWidth = (ch: string) => (/\p{M}/u.test(ch) ? 0 : isWide(ch.codePointAt(0) ?? 0) ? 2 : 1);

export function textWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch);
  return w;
}

/** Cuts to `max` columns. Paths keep their end, which is the informative part. */
export function fit(text: string, max: number, keep: "start" | "end" = "start", ellipsis = "…"): string {
  if (textWidth(text) <= max) return text;
  const room = Math.max(0, max - textWidth(ellipsis));
  const chars = [...text];
  if (keep === "end") chars.reverse();
  let used = 0;
  const out: string[] = [];
  for (const ch of chars) {
    if (used + charWidth(ch) > room) break;
    used += charWidth(ch);
    out.push(ch);
  }
  return keep === "end" ? ellipsis + out.reverse().join("") : out.join("") + ellipsis;
}
