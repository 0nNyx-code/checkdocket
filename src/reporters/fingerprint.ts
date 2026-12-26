/**
 * The "drunken bishop" walk OpenSSH uses for key fingerprints, over the diff
 * hash. Two receipts for the same change show the same picture, so a person
 * can compare them at a glance. It identifies; it does not authenticate.
 */
const WIDTH = 17;
const HEIGHT = 9;
const SYMBOLS = " .o+=*BOX@%&#/^";

export function fingerprintArt(hex: string): string[] {
  const field = Array.from({ length: HEIGHT }, () => new Array<number>(WIDTH).fill(0));
  let x = Math.floor(WIDTH / 2);
  let y = Math.floor(HEIGHT / 2);
  const start = [x, y] as const;
  for (const byte of Buffer.from(hex, "hex")) {
    for (let bits = byte, i = 0; i < 4; i++, bits >>= 2) {
      x = Math.min(WIDTH - 1, Math.max(0, x + (bits & 1 ? 1 : -1)));
      y = Math.min(HEIGHT - 1, Math.max(0, y + (bits & 2 ? 1 : -1)));
      (field[y] as number[])[x] = ((field[y] as number[])[x] ?? 0) + 1;
    }
  }
  return field.map((row, r) =>
    row
      .map((v, c) => {
        if (r === start[1] && c === start[0]) return "S";
        if (r === y && c === x) return "E";
        return SYMBOLS[Math.min(v, SYMBOLS.length - 1)];
      })
      .join(""),
  );
}
