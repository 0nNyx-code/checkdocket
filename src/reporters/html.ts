import { byWeight, duration, label, outcome, verdictLine } from "../receipts/summary.js";
import type { Receipt, StreamEvidence } from "../receipts/types.js";
import { safeText } from "../utils/term.js";
import { fingerprintArt } from "./fingerprint.js";

const esc = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const h = (s: string) => esc(safeText(s));

const CSS = `
:root{
  --ground:#eef3f0;--paper:#ffffff;--ink:#0f172a;--soft:#64748b;--rule:#e2e8f0;--well:#f8fafc;
  --pass:#059669;--pass-bg:#ecfdf5;--pass-bd:#a7f3d0;
  --fail:#dc2626;--fail-bg:#fef2f2;--fail-bd:#fecaca;
  --wait:#b45309;--wait-bg:#fffbeb;--wait-bd:#fde68a;
  --skip:#475569;--skip-bg:#f1f5f9;--skip-bd:#cbd5e1;
  --shadow:0 12px 32px rgba(15,23,42,.07);
}
@media (prefers-color-scheme:dark){:root{
  --ground:#070e0b;--paper:#0f1a15;--ink:#ecfdf5;--soft:#94a3b8;--rule:#1e3028;--well:#09120e;
  --pass:#34d399;--pass-bg:#052e1e;--pass-bd:#065f46;
  --fail:#f87171;--fail-bg:#2d0e11;--fail-bd:#7f1d1d;
  --wait:#fbbf24;--wait-bg:#2a1d06;--wait-bd:#78350f;
  --skip:#94a3b8;--skip-bg:#14201b;--skip-bd:#293c33;
  --shadow:0 16px 40px rgba(0,0,0,.45);
}}
*{box-sizing:border-box}
body{margin:0;padding:28px 16px;background:var(--ground);color:var(--ink);font:14px/1.55 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
code,pre,.mono{font-family:ui-monospace,"SF Mono","Cascadia Mono","JetBrains Mono",Menlo,Consolas,"DejaVu Sans Mono",monospace}
main{max-width:860px;margin:auto;background:var(--paper);border:1px solid var(--rule);border-radius:16px;box-shadow:var(--shadow);padding:26px 28px 24px}
header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding-bottom:16px;border-bottom:1px solid var(--rule);color:var(--soft);font-size:13px}
.brand{display:flex;align-items:center;gap:10px}
.name{color:var(--ink);font-weight:700;font-size:15px}.name i{font-style:normal;color:var(--pass)}
.repo{background:var(--well);border:1px solid var(--rule);border-radius:999px;padding:2px 10px;font-size:12px;color:var(--soft)}
.hero{display:grid;grid-template-columns:1fr 250px;gap:20px;align-items:center;padding:20px 0 18px}
.verdict-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
h1{font-size:34px;line-height:1.05;margin:0;letter-spacing:-.03em;font-weight:800}
.sub{margin:6px 0 0;color:var(--soft);font-size:14px}
.kpi{background:var(--well);border:1px solid var(--rule);border-radius:12px;padding:12px 14px}
.kpi-top{display:flex;justify-content:space-between;align-items:baseline;font-size:12px;color:var(--soft);margin-bottom:8px}
.kpi-top strong{color:var(--ink);font-size:13px}
.track{height:8px;border-radius:999px;background:var(--rule);overflow:hidden}
.fill{height:100%;border-radius:999px}
.kpi-meta{display:flex;justify-content:space-between;margin-top:8px;font-size:12px;color:var(--soft)}
section{border-top:1px solid var(--rule);padding-top:16px;margin-top:16px}
h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--soft);margin:0 0 10px;font-weight:700}
.PASS{color:var(--pass)}.FAIL,.TIMEOUT,.ERROR,.fail,.error{color:var(--fail)}.BLOCKED,.INCOMPLETE,.incomplete,.warning{color:var(--wait)}.SKIPPED,.info{color:var(--skip)}
.fill.PASS{background:var(--pass)}.fill.FAIL,.fill.ERROR{background:var(--fail)}.fill.INCOMPLETE,.fill.BLOCKED{background:var(--wait)}
.pill{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:.04em;border:1px solid transparent;white-space:nowrap}
.pill.PASS{color:var(--pass);background:var(--pass-bg);border-color:var(--pass-bd)}
.pill.FAIL,.pill.TIMEOUT,.pill.ERROR{color:var(--fail);background:var(--fail-bg);border-color:var(--fail-bd)}
.pill.INCOMPLETE,.pill.BLOCKED{color:var(--wait);background:var(--wait-bg);border-color:var(--wait-bd)}
.pill.SKIPPED{color:var(--skip);background:var(--skip-bg);border-color:var(--skip-bd)}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse}
td{padding:9px 12px 9px 0;vertical-align:middle;border-bottom:1px solid var(--rule)}
tr:last-child td{border-bottom:0}
td:first-child{width:1%;white-space:nowrap}
td:last-child{text-align:right;padding-right:0;white-space:nowrap}
.chk-name{font-weight:600;color:var(--ink)}
.chk-cmd{color:var(--soft);font-size:12px;display:block;overflow-wrap:anywhere}
.chk-res{font-weight:600;font-size:13px;color:var(--ink)}
.chk-time{color:var(--soft);font-size:12px;display:block}
.findings{display:grid;gap:8px;margin:0;padding:0;list-style:none}
.finding{background:var(--well);border:1px solid var(--rule);border-left:3px solid var(--wait);border-radius:8px;padding:8px 12px}
.finding.sev-fail,.finding.sev-error{border-left-color:var(--fail)}
.finding-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.finding-rule{font-weight:700;font-size:12px}
.finding-path{background:var(--paper);border:1px solid var(--rule);border-radius:6px;padding:1px 7px;font-size:12px;color:var(--ink);overflow-wrap:anywhere}
.finding-msg{margin:3px 0 0;color:var(--soft);font-size:12.5px;overflow-wrap:anywhere}
.id{display:grid;grid-template-columns:auto 1fr;gap:20px;align-items:start}
.art{margin:0;font-size:12.5px;line-height:1.18;color:var(--pass);border:1px solid var(--rule);border-radius:10px;padding:10px 12px;background:var(--well)}
dl{margin:0;display:grid;grid-template-columns:72px 1fr;gap:5px 12px;font-size:12.5px}
dt{color:var(--soft);font-weight:600}
dd{margin:0;overflow-wrap:anywhere;color:var(--ink)}
.toggles{display:flex;gap:14px;flex-wrap:wrap;margin-top:12px}
details{margin-top:8px;font-size:12.5px}
summary{cursor:pointer;color:var(--soft);font-weight:600}
summary:focus-visible{outline:2px solid var(--pass);outline-offset:3px;border-radius:4px}
details pre{background:var(--well);border:1px solid var(--rule);border-radius:8px;padding:10px 12px;overflow:auto;max-height:360px;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.list{margin:8px 0 0;padding:0;list-style:none;display:grid;gap:4px}
.list li{color:var(--soft);overflow-wrap:anywhere}
footer{margin-top:16px;padding-top:12px;border-top:1px solid var(--rule);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--soft)}
@media (max-width:640px){main{padding:20px 16px}.hero{grid-template-columns:1fr}.id{grid-template-columns:1fr}.art{justify-self:start}}
@media print{body{background:none;padding:0}main{border:0;box-shadow:none;max-width:none}}
`;

function output(name: string, stream: StreamEvidence | null): string {
  if (!stream?.excerpt.trim()) return "";
  // Keep line breaks, drop everything else that is not plain text.
  const text = stream.excerpt.trimEnd().split("\n").slice(-200).map(safeText).join("\n");
  return `<div class="chk-cmd">${name}</div><pre>${esc(text)}</pre>`;
}

function firstSentence(text: string): string {
  const clean = safeText(text).trim();
  const idx = clean.indexOf(". ");
  return idx > 0 ? clean.slice(0, idx + 1) : clean;
}

/** One self-contained file: no script, no network, and a policy that forbids both. */
export function renderHtml(receipt: Receipt): string {
  const { run, subject, policy, runner, checks, findings, limitations, tool } = receipt;
  const files = subject.changedFiles;
  const required = checks.filter((c) => c.required);
  const good = required.filter((c) => c.status === "PASS" && label(c) === c.status).length;
  const pct = required.length ? Math.round((good / required.length) * 100) : 0;
  const row = (k: string, v: string) => `<dt>${k}</dt><dd class="mono">${h(v)}</dd>`;
  const failed = checks.filter((c) => c.status !== "PASS" && c.status !== "SKIPPED");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${run.verdict}: ${h(subject.repository)}</title>
<style>${CSS}</style></head><body><main>
<header>
  <div class="brand"><span class="name mono"><i>&gt;</i>checkdocket<i>_</i></span><span class="repo mono">${h(subject.repository)}</span></div>
  <span class="mono">${h(run.startedAt.slice(0, 16).replace("T", " "))} UTC</span>
</header>
<div class="hero">
  <div>
    <div class="verdict-row"><h1 class="${run.verdict}">${run.verdict}</h1></div>
    <p class="sub">${h(verdictLine(receipt))}</p>
  </div>
  <div class="kpi">
    <div class="kpi-top"><span>Required checks</span><strong class="mono">${good}/${required.length}</strong></div>
    <div class="track"><div class="fill ${run.verdict}" style="width:${pct}%"></div></div>
    <div class="kpi-meta mono"><span>${files.length} file${files.length === 1 ? "" : "s"}${subject.dirty ? " · dirty" : ""}</span><span>${h(duration(run.durationMs))}</span></div>
  </div>
</div>
<section><h2>Checks</h2><div class="scroll"><table>${checks
    .map((c) => {
      const word = label(c);
      const cls = word === c.status ? c.status : "INCOMPLETE";
      return `<tr><td><span class="pill ${cls} mono">${word}</span></td><td><span class="chk-name">${h(c.name)}${c.required ? "" : " (optional)"}</span><span class="chk-cmd mono">${h([c.executable, ...c.args].join(" "))}</span></td><td><span class="chk-res mono">${h(outcome(c))}</span><span class="chk-time mono">${c.startedAt ? duration(c.durationMs) : "not run"}</span></td></tr>`;
    })
    .join("")}</table></div>${failed
    .map((c) => {
      const body = output("stdout", c.stdout) + output("stderr", c.stderr);
      return body ? `<details open><summary>Output of ${h(c.id)}</summary>${body}</details>` : "";
    })
    .join("")}</section>
${
  findings.length > 0
    ? `<section><h2>Findings (${findings.length})</h2><ul class="findings">${byWeight(findings)
        .map(
          (f) =>
            `<li class="finding sev-${f.severity}"><div class="finding-head"><span class="finding-rule mono ${f.severity}">${h(f.ruleId)}</span>${f.path ? `<span class="finding-path mono">${h(f.path)}</span>` : ""}</div><p class="finding-msg">${h(firstSentence(f.message))}</p></li>`,
        )
        .join("")}</ul></section>`
    : ""
}
<section><h2>Diff Identity</h2><div class="id">
<pre class="art" aria-label="Fingerprint of the diff hash">${subject.diffSha256 ? esc(fingerprintArt(subject.diffSha256).join("\n")) : ""}</pre>
<div>
<dl>${row("base", `${subject.baseRef} @ ${subject.mergeBase?.slice(0, 12) ?? "unknown"}`)}${row("head", `${subject.headCommit?.slice(0, 12) ?? "unknown"}${subject.dirty ? " (+ uncommitted)" : ""}`)}${row("diff", subject.diffSha256?.slice(0, 32) ?? "unknown")}${row("config", `${policy.path} (${policy.source})`)}${row("runner", `${runner.os.split(" ")[0]} ${runner.architecture}, ${runner.runtimeVersion}`)}${row("run", run.id)}</dl>
<details><summary>${files.length} changed file${files.length === 1 ? "" : "s"}</summary><ul class="list mono">${files
    .slice(0, 500)
    .map((f) => `<li>${h(f.path)} (${f.status})</li>`)
    .join("")}</ul></details>
<details><summary>Limitations (${limitations.length})</summary><ul class="list">${limitations.map((l) => `<li>${h(l)}</li>`).join("")}</ul></details>
</div></div></section>
<footer>
  <span>Same picture, same change · unsigned diff fingerprint</span>
  <span class="mono">${h(tool.name)} ${h(tool.version)} · checks only, not proof</span>
</footer>
</main></body></html>
`;
}
