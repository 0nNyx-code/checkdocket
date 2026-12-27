import type { Freshness } from "../core/freshness.js";
import { byWeight, duration, label, nextStep, outcome, verdictLine } from "../receipts/summary.js";
import type { CheckStatus, Receipt, Verdict } from "../receipts/types.js";
import { fit, type Style, safeText, textWidth } from "../utils/term.js";
import { fingerprintArt } from "./fingerprint.js";

/** A desktop receipt you can scan in a second. Status is always a word, never only a colour. */

type Tone = "green" | "red" | "yellow" | "dim" | "bold" | "plain";
interface Span {
  text: string;
  tone?: Tone;
  bold?: boolean;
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
    sep: "·",
    more: "…",
    ok: "✔",
    bad: "✖",
    warn: "▲",
    none: "○",
    stl: "┏",
    str: "┓",
    sbl: "┗",
    sbr: "┛",
    sh: "━",
    sv: "┃",
    fill: "█",
    empty: "░",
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
    sep: "-",
    more: "...",
    ok: "+",
    bad: "x",
    warn: "!",
    none: "o",
    stl: "+",
    str: "+",
    sbl: "+",
    sbr: "+",
    sh: "=",
    sv: "|",
    fill: "#",
    empty: ".",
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

function firstSentence(text: string): string {
  const clean = safeText(text).trim();
  const idx = clean.indexOf(". ");
  return idx > 0 ? clean.slice(0, idx + 1) : clean;
}

export function renderCard(receipt: Receipt, style: Style, fresh?: Freshness, ahead: number | null = null): string {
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
        .map((s) => (s.tone ? paint(s.text, s.tone, style, s.bold === true) : s.text))
        .join("");
    const gap = Math.max(0, INNER - width(left) - width(right));
    out.push(`${frame(g.v)} ${draw(left)}${" ".repeat(gap)}${draw(right)} ${frame(g.v)}`);
  };
  const rule = () => out.push(frame(`${g.l}${g.cut.repeat(INNER + 2)}${g.r}`));

  // Top header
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

  // Verdict stamp + progress KPI band (an old PASS never looks green)
  const stale = fresh !== undefined && fresh.state !== "FRESH";
  const headline = stale ? fresh.state : run.verdict;
  const headlineTone: Tone = stale ? "red" : TONES[run.verdict];
  const headlineIcon =
    headline === "PASS" ? g.ok : headline === "INCOMPLETE" || headline === "BLOCKED" ? g.warn : g.bad;
  const stampText = `  ${headlineIcon}  ${[...headline].join(" ")}  `;
  const stampEdge = g.sh.repeat(textWidth(stampText));
  const stampBoxW = textWidth(stampText) + 2;
  const rightRoom = Math.max(0, INNER - stampBoxW - 3);

  const required = checks.filter((c) => c.required);
  const good = required.filter((c) => c.status === "PASS" && label(c) === c.status).length;
  const barLen = 12;
  const filled = required.length ? Math.floor((good / required.length) * barLen) : 0;
  const bar = g.fill.repeat(filled) + g.empty.repeat(barLen - filled);
  const durStr = duration(run.durationMs);
  const countRoom = Math.max(0, rightRoom - barLen - 2 - textWidth(durStr) - 1);
  const countsText = cut(`${good}/${required.length} checks`, countRoom);

  const n = subject.changedFiles.length;
  const changeLine = `${n} file${n === 1 ? "" : "s"} ${g.sep} ${subject.dirty ? "uncommitted" : "clean"}`;

  let statusNote: Span;
  if (stale) {
    statusNote = { text: cut("re-run verify for current code", rightRoom), tone: "red" };
  } else if (ahead && ahead > 0) {
    statusNote = { text: cut(`${g.warn} ${ahead} commit(s) not pushed`, rightRoom), tone: "yellow" };
  } else if (fresh?.state === "FRESH") {
    statusNote = { text: cut(`${g.ok} FRESH ${g.sep} matches working tree`, rightRoom), tone: "green" };
  } else {
    statusNote = { text: cut(`${subject.repository} ${g.sep} ${subject.baseRef}`, rightRoom), tone: "dim" };
  }

  row(
    [
      { text: `${g.stl}${stampEdge}${g.str}`, tone: headlineTone, bold: true },
      "   ",
      { text: bar, tone: headlineTone },
      "  ",
      { text: countsText, tone: "dim" },
    ],
    [{ text: durStr, tone: "dim" }],
  );
  row([
    { text: `${g.sv}${stampText}${g.sv}`, tone: headlineTone, bold: true },
    "   ",
    { text: cut(changeLine, rightRoom), tone: "plain" },
  ]);
  row([{ text: `${g.sbl}${stampEdge}${g.sbr}`, tone: headlineTone, bold: true }, "   ", statusNote]);

  if (stale) {
    row([
      { text: fresh.state, tone: "red", bold: true },
      `  ${cut(fresh.detail, Math.max(0, INNER - textWidth(fresh.state) - 2))}`,
    ]);
    for (const path of fresh.changedSince.slice(0, 3)) {
      row([{ text: `  ${cut(path, INNER - 2, "end")}`, tone: "dim" }]);
    }
    if (fresh.changedSince.length > 3) {
      row([{ text: `  +${fresh.changedSince.length - 3} more changed`, tone: "dim" }]);
    }
  } else {
    row([
      { text: run.verdict, tone: TONES[run.verdict] },
      `  ${cut(verdictLine(receipt), Math.max(0, INNER - textWidth(run.verdict) - 2))}`,
    ]);
  }

  // Checks list
  rule();
  for (const c of checks) {
    const word = label(c);
    const suspicious = word !== c.status;
    const tone = suspicious ? "yellow" : TONES[c.status];
    const icon = suspicious ? g.warn : c.status === "PASS" ? g.ok : c.status === "SKIPPED" ? g.none : g.bad;
    const timeStr = (c.startedAt ? duration(c.durationMs) : "-").padStart(8);
    const prefix = `${icon} ${word.padEnd(9)}`;
    const prefixW = textWidth(prefix);
    const timeW = textWidth(timeStr);
    const name = cut(`${c.id}${c.required ? "" : " (optional)"}`, 24);
    const nameW = textWidth(name);
    const maxResult = Math.max(0, INNER - prefixW - 1 - nameW - 4 - timeW);
    const result = cut(outcome(c), maxResult);
    const dotsLen = Math.max(1, INNER - prefixW - 1 - nameW - 1 - textWidth(result) - 1 - timeW - 1);
    row(
      [{ text: prefix, tone }, " ", name, " ", { text: g.dot.repeat(dotsLen), tone: "dim" }, " ", result],
      [{ text: timeStr, tone: "dim" }],
    );
  }

  // Findings (compact 1-line entries instead of multi-line prose)
  if (findings.length > 0) {
    rule();
    for (const f of byWeight(findings).slice(0, 6)) {
      const bad = f.severity === "fail" || f.severity === "error";
      const ruleText = cut(f.ruleId, 26);
      const rulePad = textWidth(ruleText) < 22 ? `${ruleText}${" ".repeat(22 - textWidth(ruleText))}` : ruleText;
      const badge = `${bad ? g.bad : g.warn} ${rulePad}`;
      const detailRoom = Math.max(0, INNER - textWidth(badge) - 2);
      const detail = f.path ? cut(f.path, detailRoom, "end") : cut(firstSentence(f.message), detailRoom, "start");
      row([
        { text: badge, tone: bad ? "red" : "yellow" },
        ...(detail ? ["  ", { text: detail, tone: f.path ? "plain" : "dim" } satisfies Span] : []),
      ]);
    }
    if (findings.length > 6) {
      row([{ text: `  +${findings.length - 6} more (run: checkdocket report)`, tone: "dim" }]);
    }
  }

  // Diff fingerprint + metadata side-by-side
  rule();
  const facts: [string, string][] = [
    ["base", `${subject.baseRef} @ ${subject.mergeBase?.slice(0, 10) ?? "unknown"}`],
    ["head", subject.headCommit?.slice(0, 10) ?? "unknown"],
    ["diff", subject.diffSha256?.slice(0, 16) ?? "unknown"],
    ["config", `${receipt.policy.source} ${g.sep} ${receipt.policy.sha256?.slice(0, 10) ?? "unknown"}`],
    [
      "runner",
      `${receipt.runner.os.split(" ")[0]} ${receipt.runner.architecture} ${g.sep} ${receipt.runner.runtimeVersion}`,
    ],
    ["tool", `${tool.name} ${tool.version}`],
  ];
  const art = subject.diffSha256 ? fingerprintArt(subject.diffSha256) : Array.from({ length: 9 }, () => " ".repeat(17));
  const box = [`+${"-".repeat(17)}+`, ...art.map((l) => `|${l}|`), `+${"-".repeat(17)}+`];
  const metaRoom = INNER - 22;
  box.forEach((line, i) => {
    let text: Line = [];
    const fact = facts[i - 1];
    if (fact) {
      text = [{ text: fact[0].padEnd(8), tone: "dim" }, cut(fact[1], Math.max(0, metaRoom - 8), "start")];
    } else if (i === 8) {
      text = [{ text: cut("Same picture, same change", metaRoom), tone: "dim" }];
    } else if (i === 9) {
      text = [{ text: cut(`Unsigned ${g.sep} checks only, not proof`, metaRoom), tone: "dim" }];
    }
    row([{ text: line, tone: "green" }, "   ", ...text]);
  });

  out.push(frame(`${g.bl}${g.h.repeat(INNER + 2)}${g.br}`));

  const next = stale ? "checkdocket verify --execute   checks the current code" : nextStep(receipt);
  if (next) out.push(`  ${paint("next", "dim", style)}  ${next}`);
  return `${out.join("\n")}\n`;
}
