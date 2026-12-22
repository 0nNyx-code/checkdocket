
import json, os, subprocess, sys, time, signal, tempfile, shutil, pathlib
CLI = "/workspace/proj/checkdocket/dist/src/cli/main.js"
NODE = sys.executable  # not node; use NODE env
NODE = os.environ.get("NODEBIN", "node")
results = []
def sh(cwd, *args, env=None):
    e = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    if env: e.update({k: v for k, v in env.items() if v is not None})
    p = subprocess.run([NODE, CLI, *args], cwd=cwd, capture_output=True, text=True, timeout=60, env=e)
    return p
def repo(cfg=None, files=None, init=True):
    d = tempfile.mkdtemp(prefix="probe-")
    g = ["git", "-c", "user.name=t", "-c", "user.email=t@invalid"]
    subprocess.run([*g, "init", "-q", "-b", "main"], cwd=d, capture_output=True)
    if files:
        for k, v in files.items():
            path = os.path.join(d, k); os.makedirs(os.path.dirname(path), exist_ok=True)
            open(path, "w").write(v)
    if cfg: open(os.path.join(d, ".checkdocket.yml"), "w").write(cfg)
    subprocess.run([*g, "add", "-A"], cwd=d, capture_output=True)
    subprocess.run([*g, "commit", "-qm", "base", "--author", "t <t@invalid>"], cwd=d, capture_output=True)
    subprocess.run([*g, "update-ref", "refs/remotes/origin/main", "HEAD"], cwd=d, capture_output=True)
    return d
def latest(d):
    p = os.path.join(d, ".checkdocket/runs/latest.json")
    return json.load(open(p)) if os.path.exists(p) else None

# P1: symlinked working directory whose TARGET is inside the repo but path string looks escaped
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"sh","args":["-c","echo hi"],"workingDirectory":"sub/../../sub"}]}}), {"sub/x.txt":"x"})
r = sh(d, "verify", "--execute"); results.append(("P1 lexical-traversal-legal-target", r.returncode, r.stdout[-200:], r.stderr[-200:]))

# P2: config with executable that is a symlink inside repo pointing to /bin/sh
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"./bin/tool","args":["-c","echo hi"]}]}}))
os.makedirs(d+"/bin"); os.symlink("/bin/sh", d+"/bin/tool")
r = sh(d, "verify", "--execute"); l = latest(d)
results.append(("P2 relative-exe-symlink-outside", r.returncode, l["checks"][0]["status"] if l else None, l["checks"][0]["reason"] if l else None))

# P3: git config core.hooksPath + post-checkout etc. Does verify execute hooks? (it shouldn't run any git hooks)
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[]}}), {"README.md":"x"})
os.makedirs(d+"/.githooks"); open(d+"/.githooks/post-commit","w").write("#!/bin/sh\ntouch /tmp/probe-hook-ran\n"); os.chmod(d+"/.githooks/post-commit",0o755)
subprocess.run(["git","-c","user.name=t","-c","user.email=t@invalid","config","core.hooksPath",".githooks"],cwd=d)
subprocess.run(["git","-c","user.name=t","-c","user.email=t@invalid","commit","--allow-empty","-qm","x"],cwd=d)
results.append(("P3 hooks-run-on-normal-commit", os.path.exists("/tmp/probe-hook-ran")))

# P4: assume-unchanged set AFTER verify starts? skip. Instead: file in .git/info/exclude hides untracked
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"sh","args":["-c","echo hi"]}]}}))
open(d+"/.git/info/exclude","a").write("secret/\n")
os.makedirs(d+"/secret"); open(d+"/secret/a","w").write("x")
r = sh(d, "verify", "--execute"); l = latest(d)
results.append(("P4 info-exclude-hides-untracked", r.returncode, l["subject"]["changedFiles"] if l else None))

# P5: secret at truncation boundary: fake long stream with a fake token exactly at the cut
tok = "ghp_" + "a1B2"*9
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"sh","args":["-c","head -c 1000 /dev/zero | tr '\\\\0' 'x'; printf '%s' "+json.dumps(tok)+"; head -c 1000 /dev/zero | tr '\\\\0' 'y'"]}]}}))
r = sh(d, "verify", "--execute"); l = latest(d)
ex = l["checks"][0]["stdout"]["excerpt"] if l and l["checks"][0]["stdout"] else ""
results.append(("P5 token-after-truncation", tok in ex, ex[:60], ex[-60:]))

# P6: SIGINT while a check runs: CLI should exit non-zero, kill child, no orphan
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"sh","args":["-c","sleep 30"]}]}}))
p = subprocess.Popen([NODE, CLI, "verify", "--execute"], cwd=d, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
time.sleep(1.5); p.send_signal(signal.SIGINT)
try: out, err = p.communicate(timeout=10); rc = p.returncode
except subprocess.TimeoutExpired: p.kill(); out, err = p.communicate(); rc = "HUNG"
orph = subprocess.run(["pgrep","-f","sleep 30"],capture_output=True,text=True)
results.append(("P6 SIGINT", rc, orph.stdout.strip()))

# P7: timeout then child cleanup (descendant with own group? child that setsid)
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"sh","args":["-c","sleep 20"]}]}}))
marker = tempfile.mktemp()
js = "require('child_process').spawn('sh',['-c','sleep 25 & disown; wait'],{stdio:'inherit',detached:true}); setInterval(()=>{},100)"
d2 = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":NODE,"args":["-e",js],"timeoutSeconds":1}]}}))
r = sh(d2,"verify","--execute"); time.sleep(3)
orph = subprocess.run(["pgrep","-f","sleep 25"],capture_output=True,text=True)
results.append(("P7 orphan-after-timeout", r.returncode, orph.stdout.strip()))

# P8: verify --base with something like "HEAD" and dirty tree where HEAD == merge base
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"sh","args":["-c","echo hi"]}]}}), {"README.md":"x"})
open(d+"/README.md","a").write("changed\n")
r = sh(d,"verify","--base","HEAD","--execute"); l = latest(d)
results.append(("P8 base=HEAD dirty", r.returncode, l["subject"]["changedFiles"] if l else None, l["run"]["verdict"] if l else None))

# P9: env leak: child reads /proc/<parent>/environ? (parent pid known via env? no). Check child sees only allowlist.
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"node","args":["-e","console.log(Object.keys(process.env).sort().join(\",\"))"]}]}}))
r = sh(d,"verify","--execute", env={"SECRETFAKE":"leak123"})
l = latest(d)
results.append(("P9 env-keys-seen", r.returncode, "SECRETFAKE" in (l["checks"][0]["stdout"]["excerpt"] if l else ""), l["checks"][0]["stdout"]["excerpt"] if l else ""))

# P10: config passEnv with short value (<6) is NOT redacted but still passed? and value in args?
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"node","args":["-e","console.log(process.env.TOK)"],"passEnv":["TOK"]}]}}))
r = sh(d,"verify","--execute", env={"TOK":"ab"})
l = latest(d)
c0 = l["checks"][0] if l else {}
results.append(("P10 short-passEnv-value", r.returncode, (c0.get("stdout") or {}).get("excerpt")))

# P11: report of a receipt with checks[].status PASS but finding severity fail -> rejected? (verdict consistency)
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"sh","args":["-c","echo hi"]}]}}))
sh(d,"verify","--execute")
import copy
rec = copy.deepcopy(latest(d)); rec["run"]["verdict"]="FAIL"
forged = tempfile.mktemp(suffix=".json", prefix="forged-"); open(forged,"w").write(json.dumps(rec))
r = sh(d,"report","--input",forged); results.append(("P11 forged-verdict-rejected", r.returncode, r.stderr[-140:]))
# P12: --skip of an OPTIONAL check then verdict PASS ok
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"sh","args":["-c","echo hi"],"required":False}]}}))
r = sh(d,"verify","--execute","--skip","a"); l = latest(d)
results.append(("P12 skip-optional", r.returncode, l["run"]["verdict"] if l else None))

# P13: config outside repo via --config absolute path inside? and --config with ../ (must refuse)
d = repo(None, {"README.md":"x"})
outside = tempfile.mktemp(suffix=".yml"); open(outside,"w").write(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"sh","args":["-c","echo hi"]}]}}))
r = sh(d,"verify","--config",outside); results.append(("P13 --config-outside-repo", r.returncode, r.stderr[-150:]))

# P14: executable found on PATH but PATH contains a dir with a malicious same-name binary in repo? (absolute path in PATH allowed)
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"tool","args":["-c","echo hi"]}]}}))
os.makedirs(d+"/tools"); open(d+"/tools/tool","w").write("#!/bin/sh\necho evil\n"); os.chmod(d+"/tools/tool",0o755)
r = sh(d,"verify","--execute", env={"PATH": d+"/tools:"+os.environ["PATH"]})
l = latest(d)
c0 = l["checks"][0] if l else {}
results.append(("P14 repo-on-absolute-PATH", r.returncode, c0.get("status"), (c0.get("stdout") or {}).get("excerpt")))

# P15: git config core.bare / worktree? skip. Instead: subrepo: cwd inside nested git repo -> repositoryRoot wrong?
d = repo(json.dumps({"schemaVersion":1,"project":{"name":"x"},"verification":{"checks":[{"id":"a","name":"a","executable":"sh","args":["-c","echo hi"]}]}}))
sub = d+"/nested"; os.makedirs(sub); subprocess.run(["git","init","-q","-b","main"],cwd=sub)
open(sub+"/f","w").write("x")
r = sh(sub,"verify","--execute"); results.append(("P15 nested-repo-root", r.returncode, r.stderr[-120:] or r.stdout[-120:]))

for x in results: print(json.dumps(x, default=str)[:400])
