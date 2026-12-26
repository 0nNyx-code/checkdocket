import type { Freshness } from "../core/freshness.js";
import { byWeight, duration, label, nextStep, outcome, verdictLine } from "../receipts/summary.js";
import type { CheckStatus, Receipt, Verdict } from "../receipts/types.js";
import { fit, type Style, safeText, textWidth } from "../utils/term.js";
import { fingerprintArt } from "./fingerprint.js";

/** A receipt you can read in the terminal. Status is always a word, never only a colour. */

type Tone = "green" | "red" | "yellow" | "dim" | "bold" | "plain";
interface Span {
  text: string;
  tone?: Tone;
}
type Line = (string | Span)[];

const SGR: Record<Tone, string> = { green: "32", red: "31", yellow: "33", dim: "2", bold: "1", plain: "" };
const INNER = 68;

const GLYPHS = {
  unicode: {
    tl: "╭",
    tr: "╮",
    bl: "╰",
    br: "╯",
    h: "─",
    v: "│",
    l: "├",
    r: "┤",
    cut: "╌",
    dot: "·",
    more: "…",
    ok: "✔",
    bad: "✖",
    warn: "▲",
    none: "○",
  },
  ascii: {
    tl: "+",
    tr: "+",
    bl: "+",
    br: "+",
    h: "-",
    v: "|",
    l: "+",
    r: "+",
    cut: "-",
    dot: ".",
    more: "...",
    ok: "+",
    bad: "x",
    warn: "!",
    none: "o",
  },
} as const;

const TONES: Record<Verdict | CheckStatus, Tone> = {
  PASS: "green",
  FAIL: "red",
  TIMEOUT: "red",
  ERROR: "red",
  BLOCKED: "yellow",
  INCOMPLETE: "yellow",
  SKIPPED: "dim",
};

export function paint(text: string, tone: Tone, style: Style, bold = false): string {
  const codes = [bold ? "1" : "", SGR[tone]].filter(Boolean).join(";");
  return style.color && codes ? `\x1b[${codes}m${text}\x1b[0m` : text;
}

export function renderCard(receipt: Receipt, style: Style, fresh?: Freshness): string {
  const g = style.unicode ? GLYPHS.unicode : GLYPHS.ascii;
  const { run, subject, checks, findings, tool } = receipt;
  const out: string[] = [];
  const frame = (s: string) => paint(s, "dim", style);
  const cut = (s: string, max: number, keep: "start" | "end" = "start") => fit(safeText(s), max, keep, g.more);

  const row = (left: Line, right: Line = []) => {
    const spans = (line: Line) => line.map((s) => (typeof s === "string" ? { text: s } : s));
    const width = (line: Line) => spans(line).reduce((n, s) => n + textWidth(s.text), 0);
    const draw = (line: Line) =>
      spans(line)
        .map((s) => (s.tone ? paint(s.text, s.tone, style) : s.text))
        .join("");
    const gap = Math.max(0, INNER - width(left) - width(right));
    out.push(`${frame(g.v)} ${draw(left)}${" ".repeat(gap)}${draw(right)} ${frame(g.v)}`);
  };
  const rule = () => out.push(frame(`${g.l}${g.cut.repeat(INNER + 2)}${g.r}`));

  out.push(frame(`${g.tl}${g.h.repeat(INNER + 2)}${g.tr}`));
  row(
    [
      { text: ">", tone: "green" },
      { text: "checkdocket", tone: "bold" },
      { text: "_", tone: "green" },
    ],
    [{ text: `${run.startedAt.slice(0, 16).replace("T", " ")} UTC`, tone: "dim" }],
  );
  rule();

  for (const c of checks) {
    const word = label(c);
    const suspicious = word !== c.status;
    const tone = suspicious ? "yellow" : TONES[c.status];
    const icon = suspicious ? g.warn : c.status === "PASS" ? g.ok : c.status === "SKIPPED" ? g.none : g.bad;
    const time = c.startedAt ? duration(c.durationMs) : "-";
    const name = cut(`${c.id}${c.required ? "" : " (optional)"}`, 26);
    const result = cut(outcome(c), INNER - 23 - textWidth(name));
    const used = 11 + textWidth(name) + textWidth(result) + 9;
    const dots = g.dot.repeat(Math.max(1, INNER - used - 2));
    row(
      [{ text: `${icon} ${word.padEnd(9)}`, tone }, name, " ", { text: dots, tone: "dim" }, " ", result],
      [{ text: time.padStart(9), tone: "dim" }],
    );
  }

  if (findings.length > 0) {
    rule();
    for (const f of byWeight(findings).slice(0, 8)) {
      const bad = f.severity === "fail" || f.severity === "error";
      const rule = f.ruleId;
      row([
        { text: `${bad ? g.bad : g.warn} ${rule}`, tone: bad ? "red" : "yellow" },
        f.path ? `  ${cut(f.path, INNER - textWidth(rule) - 4, "end")}` : "",
      ]);
      for (const line of wrap(safeText(f.message), INNER - 2, g.more)) row([{ text: `  ${line}`, tone: "dim" }]);
    }
    if (findings.length > 8) row([{ text: `  and ${findings.length - 8} more in the full report`, tone: "dim" }]);
  }

  rule();
  const n = subject.changedFiles.length;
  const facts: [string, string][] = [
    ["change", `${n} file${n === 1 ? "" : "s"}${subject.dirty ? ", some not committed" : ""}`],
    ["base", `${subject.baseRef} @ ${subject.mergeBase?.slice(0, 10) ?? "unknown"}`],
    ["head", subject.headCommit?.slice(0, 10) ?? "unknown"],
    ["diff", subject.diffSha256?.slice(0, 16) ?? "unknown"],
    ["config", `${receipt.policy.source} copy, ${receipt.policy.sha256?.slice(0, 10) ?? "unknown"}`],
    ["runner", `${receipt.runner.os.split(" ")[0]} ${receipt.runner.architecture}, ${receipt.runner.runtimeVersion}`],
    ["tool", `${tool.name} ${tool.version}`],
  ];
  const art = subject.diffSha256 ? fingerprintArt(subject.diffSha256) : [];
  const box = [`+${"-".repeat(17)}+`, ...art.map((l) => `|${l}|`), `+${"-".repeat(17)}+`];
  box.forEach((line, i) => {
    const fact = facts[i - 2];
    const text: Line = fact ? [{ text: fact[0].padEnd(8), tone: "dim" }, cut(fact[1], INNER - 31, "start")] : [];
    row([{ text: line, tone: "green" }, "   ", ...text]);
  });
  row([{ text: "Same picture, same change. It names the diff; it signs nothing.", tone: "dim" }]);

  rule();
  row(
    [{ text: run.verdict, tone: TONES[run.verdict] }, `  ${verdictLine(receipt)}`],
    [{ text: duration(run.durationMs), tone: "dim" }],
  );
  if (fresh) {
    const tone = fresh.state === "FRESH" ? "green" : "red";
    row([{ text: fresh.state, tone }, `  ${cut(fresh.detail, INNER - fresh.state.length - 2)}`]);
    for (const path of fresh.changedSince.slice(0, 5)) row([{ text: `  ${cut(path, INNER - 2, "end")}`, tone: "dim" }]);
    if (fresh.changedSince.length > 5) row([{ text: `  and ${fresh.changedSince.length - 5} more`, tone: "dim" }]);
  }
  row([{ text: "Covers these checks only. Not a claim that the change is correct.", tone: "dim" }]);
  out.push(frame(`${g.bl}${g.h.repeat(INNER + 2)}${g.br}`));

  const next =
    fresh && fresh.state !== "FRESH" ? "checkdocket verify --execute   checks the current code" : nextStep(receipt);
  if (next) out.push(`  ${paint("next", "dim", style)}  ${next}`);
  return `${out.join("\n")}\n`;
}

function wrap(text: string, width: number, ellipsis: string): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const piece = fit(word, width, "start", ellipsis);
    if (line && textWidth(line) + 1 + textWidth(piece) > width) {
      lines.push(line);
      line = piece;
    } else line = line ? `${line} ${piece}` : piece;
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}
