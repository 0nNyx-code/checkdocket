import { byWeight, duration, label, outcome, verdictLine } from "../receipts/summary.js";
import type { Receipt, StreamEvidence } from "../receipts/types.js";
import { safeText } from "../utils/term.js";
import { fingerprintArt } from "./fingerprint.js";

const esc = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const h = (s: string) => esc(safeText(s));

const CSS = `
:root{--ground:#e4e9e6;--paper:#fcfdfc;--ink:#0b1a15;--soft:#51635b;--rule:#c3cec8;--pass:#07733c;--fail:#b3261e;--wait:#7d5200;--well:#eef2f0}
@media (prefers-color-scheme:dark){:root{--ground:#07100c;--paper:#101c17;--ink:#e6efea;--soft:#93a69d;--rule:#2b3c34;--pass:#3ddc84;--fail:#ff8a80;--wait:#f2b84b;--well:#0a1410}}
*{box-sizing:border-box}
body{margin:0;padding:32px 16px;background:var(--ground);color:var(--ink);font:15px/1.5 ui-monospace,"SF Mono","Cascadia Mono","JetBrains Mono",Menlo,Consolas,monospace}
main{max-width:820px;margin:auto;background:var(--paper);padding:32px 32px 44px;--n:10px;-webkit-mask:conic-gradient(from -45deg at bottom,#0000,#000 1deg 89deg,#0000 90deg) 50%/calc(2*var(--n)) 100%;mask:conic-gradient(from -45deg at bottom,#0000,#000 1deg 89deg,#0000 90deg) 50%/calc(2*var(--n)) 100%}
header{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;color:var(--soft)}
.name{color:var(--ink);font-weight:700}.name i{font-style:normal;color:var(--pass)}
h1{font-size:clamp(40px,9vw,68px);line-height:1;margin:28px 0 8px;letter-spacing:-.03em}
h2{font-size:15px;margin:0 0 10px}
section{border-top:2px dashed var(--rule);margin-top:26px;padding-top:20px}
.PASS{color:var(--pass)}.FAIL,.TIMEOUT,.ERROR,.fail,.error{color:var(--fail)}.BLOCKED,.INCOMPLETE,.incomplete,.warning{color:var(--wait)}.SKIPPED,.info{color:var(--soft)}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse}td{padding:7px 14px 7px 0;vertical-align:top;border-bottom:1px solid var(--rule)}tr:last-child td{border:0}td:last-child{text-align:right;padding-right:0;white-space:nowrap;color:var(--soft)}
td:first-child{font-weight:700;white-space:nowrap}
small{color:var(--soft);font-size:13px;display:block;overflow-wrap:anywhere}
ul{margin:0;padding:0;list-style:none}li{margin:0 0 10px;overflow-wrap:anywhere}li b{font-weight:700}
.id{display:grid;grid-template-columns:auto 1fr;gap:28px;align-items:center}
.art{margin:0;line-height:1.15;color:var(--pass);border:1px solid var(--rule);padding:8px 10px;background:var(--well)}
dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:4px 16px}dt{color:var(--soft)}dd{margin:0;overflow-wrap:anywhere}
details{margin-top:10px}summary{cursor:pointer}summary:focus-visible{outline:2px solid var(--pass);outline-offset:3px}
details pre{background:var(--well);padding:12px;overflow:auto;max-height:420px;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}
.note{color:var(--soft);font-size:13px}
@media (max-width:600px){main{padding:22px 18px 36px}.id{grid-template-columns:1fr}.art{justify-self:start}}
@media print{body{background:none;padding:0}main{-webkit-mask:none;mask:none;max-width:none}}
`;

function output(name: string, stream: StreamEvidence | null): string {
  if (!stream?.excerpt.trim()) return "";
  // Keep line breaks, drop everything else that is not plain text.
  const text = stream.excerpt.trimEnd().split("\n").slice(-200).map(safeText).join("\n");
  return `<small>${name}</small><pre>${esc(text)}</pre>`;
}

/** One self-contained file: no script, no network, and a policy that forbids both. */
export function renderHtml(receipt: Receipt): string {
  const { run, subject, policy, runner, checks, findings, limitations, tool } = receipt;
  const files = subject.changedFiles;
  const row = (k: string, v: string) => `<dt>${k}</dt><dd>${h(v)}</dd>`;
  const failed = checks.filter((c) => c.status !== "PASS" && c.status !== "SKIPPED");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${run.verdict}: ${h(subject.repository)}</title>
<style>${CSS}</style></head><body><main>
<header><span class="name"><i>&gt;</i>checkdocket<i>_</i></span><span>${h(run.startedAt.slice(0, 16).replace("T", " "))} UTC</span></header>
<h1 class="${run.verdict}">${run.verdict}</h1>
<div>${h(verdictLine(receipt))}<small>${h(subject.repository)}</small></div>
<section><h2>Checks</h2><div class="scroll"><table>${checks
    .map(
      (c) =>
        `<tr><td class="${label(c) === c.status ? c.status : "INCOMPLETE"}">${label(c)}</td><td>${h(c.name)}${c.required ? "" : " (optional)"}<small>${h([c.executable, ...c.args].join(" "))}</small></td><td>${h(outcome(c))}<small>${c.startedAt ? duration(c.durationMs) : "not run"}</small></td></tr>`,
    )
    .join("")}</table></div>${failed
    .map((c) => {
      const body = output("stdout", c.stdout) + output("stderr", c.stderr);
      return body ? `<details open><summary>Output of ${h(c.id)}</summary>${body}</details>` : "";
    })
    .join("")}</section>
${
  findings.length > 0
    ? `<section><h2>Worth a look</h2><ul>${byWeight(findings)
        .map(
          (f) =>
            `<li><b class="${f.severity}">${h(f.ruleId)}</b>${f.path ? ` ${h(f.path)}` : ""}<small>${h(f.message)}</small></li>`,
        )
        .join("")}</ul></section>`
    : ""
}
<section><h2>What was checked</h2><div class="id">
<pre class="art" aria-label="Fingerprint of the diff hash">${subject.diffSha256 ? esc(fingerprintArt(subject.diffSha256).join("\n")) : ""}</pre>
<dl>${row("base", `${subject.baseRef} @ ${subject.mergeBase?.slice(0, 12) ?? "unknown"}`)}${row("head", `${subject.headCommit?.slice(0, 12) ?? "unknown"}${subject.dirty ? ", plus uncommitted changes" : ""}`)}${row("diff", subject.diffSha256 ?? "unknown")}${row("config", `${policy.path} (${policy.source} copy)`)}${row("runner", `${runner.os} ${runner.architecture}, ${runner.runtimeVersion}`)}${row("run", run.id)}</dl></div>
<p class="note">Two receipts with the same picture describe the same change. It identifies the diff; it is not a signature.</p>
<details><summary>${files.length} changed file${files.length === 1 ? "" : "s"}</summary><ul>${files
    .slice(0, 500)
    .map((f) => `<li>${h(f.path)} <small>${f.status}</small></li>`)
    .join("")}</ul></details></section>
<section><h2>What this does not cover</h2><ul class="note">${limitations.map((l) => `<li>${h(l)}</li>`).join("")}</ul>
<small>${h(tool.name)} ${h(tool.version)}</small></section>
</main></body></html>
`;
}
