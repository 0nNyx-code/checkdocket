import { execFileSync } from "node:child_process";
import type { Freshness } from "../core/freshness.js";
import { byWeight, label, nextStep } from "../receipts/summary.js";
import type { Receipt } from "../receipts/types.js";
import { fit, type Style, safeText, textWidth } from "../utils/term.js";
import { paint } from "./card.js";

/** Commits that reviewers cannot see yet. null when there is no upstream. */
export function unpushed(cwd: string): number | null {
  try {
    const out = execFileSync("git", ["-C", cwd, "rev-list", "--count", "@{u}..HEAD"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    return Number(String(out).trim());
  } catch {
    return null;
  }
}

/** A receipt for phones and split panes: stamp first, few words. */
export function renderMini(r: Receipt, style: Style, columns = 40, fresh?: Freshness, ahead: number | null = null) {
  const u = style.unicode;
  const width = Math.max(30, Math.min(columns, 48));
  const stale = fresh !== undefined && fresh.state !== "FRESH";
  // An old PASS must never look green.
  const word = stale ? fresh.state : r.run.verdict;
  const tone = word === "PASS" ? "green" : word === "INCOMPLETE" || word === "BLOCKED" ? "yellow" : "red";
  const [ok, bad, warn] = u ? ["✔", "✖", "▲"] : ["+", "x", "!"];
  const icon = word === "PASS" ? ok : tone === "yellow" ? warn : bad;
  const stamp = `  ${icon}  ${[...word].join(" ")}  `;
  const edge = (u ? "━" : "=").repeat(textWidth(stamp));
  const [tl, tr, bl, br, v] = u ? ["┏", "┓", "┗", "┛", "┃"] : ["+", "+", "+", "+", "|"];
  const rule = paint((u ? "─" : "-").repeat(width), "dim", style);

  const required = r.checks.filter((c) => c.required);
  const good = required.filter((c) => c.status === "PASS" && label(c) === c.status).length;
  const filled = required.length ? Math.floor((good / required.length) * 12) : 0;
  const bar = (u ? "█" : "#").repeat(filled) + (u ? "░" : ".").repeat(12 - filled);

  const out = [
    paint(">checkdocket_", "bold", style),
    ...[`${tl}${edge}${tr}`, `${v}${stamp}${v}`, `${bl}${edge}${br}`].map((l) => paint(l, tone, style, true)),
    `${paint(bar, tone, style)} ${good}/${required.length} checks`,
    rule,
  ];
  for (const c of r.checks) {
    const state = label(c);
    const passed = state === "PASS";
    const colour = passed ? "green" : state === "FAIL" ? "red" : "yellow";
    const name = fit(safeText(c.id), width - textWidth(state) - 3, "start", "..");
    const gap = " ".repeat(Math.max(1, width - textWidth(name) - textWidth(state) - 2));
    out.push(
      `${paint(passed ? ok : state === "FAIL" ? bad : warn, colour, style)} ${name}${gap}${paint(state, colour, style)}`,
    );
  }
  if (r.findings.length) out.push(rule);
  for (const f of byWeight(r.findings).slice(0, 3)) {
    out.push(paint(`${warn} ${fit(f.ruleId, width - 2)}`, "yellow", style));
    if (f.path) out.push(`  ${fit(safeText(f.path), width - 2, "end", "..")}`);
  }
  if (r.findings.length > 3) out.push(`  +${r.findings.length - 3} more`);
  out.push(rule);
  if (ahead) out.push(paint(`${warn} ${ahead} commit(s) not pushed`, "yellow", style));
  const next = stale ? "checkdocket verify --execute" : nextStep(r);
  if (next) out.push(`next: ${next}`);
  return `${out.join("\n")}\n`;
}
