#!/usr/bin/env node
// Atrapa `gh`: stan w $FAKE_DIR/gh.json, wywołania w $FAKE_DIR/gh.log.
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const dir = process.env.FAKE_DIR;
const file = `${dir}/gh.json`;
const s = JSON.parse(readFileSync(file, "utf8"));
const a = process.argv.slice(2);
appendFileSync(`${dir}/gh.log`, JSON.stringify(a) + "\n");
const opt = (n) => (a.includes(n) ? a[a.indexOf(n) + 1] : undefined);
const save = () => writeFileSync(file, JSON.stringify(s));
const out = (v) => process.stdout.write(typeof v === "string" ? v : JSON.stringify(v));
const stdin = () => readFileSync(0, "utf8");
if (s.fail) { process.stderr.write(s.fail); process.exit(1); }
const sha = (b) => { try { return execFileSync("git", ["-C", `${dir}/origin.git`, "rev-parse", b], { encoding: "utf8" }).trim(); } catch { return null; } };
const pr = (p) => ({ ...p, headRefOid: p.state === "OPEN" ? sha(p.headRefName) ?? p.headRefOid : p.headRefOid });
const now = () => new Date().toISOString();
const [k, v] = a;
if (k === "repo") out({ nameWithOwner: "me/app", viewerPermission: s.permission ?? "ADMIN" });
else if (k === "label") { s.labels ??= []; if (s.labels.includes(a[2])) { process.stderr.write(`label with name "${a[2]}" already exists`); process.exit(1); } s.labels.push(a[2]); save(); }
else if (k === "api" && /\/labels$/.test(opt("POST") ?? "")) {
  const n = Number(opt("POST").match(/issues\/(\d+)\/labels$/)[1]);
  ([...s.issues, ...s.prs].find((x) => x.number === n).labels ??= []).push({ name: opt("-f").replace("labels[]=", "") });
  save();
} else if (k === "api") out("me\n");
else if (v === "list") {
  let l = k === "issue" ? s.issues : s.prs.map(pr);
  if (opt("--state") === "open") l = l.filter((x) => x.state === "OPEN");
  if (opt("--head")) l = l.filter((x) => x.headRefName === opt("--head"));
  out(l);
} else if (k === "release") {
  if (v === "view") { if (!s.releases.some((r) => r.tag === a[2])) { process.stderr.write("release not found"); process.exit(1); } out({}); }
  else { s.releases.push({ tag: a[2], sha: opt("--target"), notes: stdin() }); save(); }
} else if (v === "create") {
  const n = s.next++;
  if (k === "issue") s.issues.push({ number: n, title: opt("--title"), body: stdin(), author: { login: "me" }, url: `http://gh/${n}`, createdAt: now(), state: "OPEN", comments: [] });
  else s.prs.push({ number: n, title: opt("--title"), body: stdin(), author: { login: "me" }, url: `http://gh/${n}`, headRefName: opt("--head"), headRefOid: "", baseRefName: opt("--base"), isDraft: true, mergeable: "MERGEABLE", statusCheckRollup: [], state: "OPEN", comments: [] });
  save();
} else {
  const x = (k === "issue" ? s.issues : s.prs).find((i) => i.number === Number(a[2]));
  if (!x) { process.stderr.write(`GraphQL: Could not resolve to ${k === "issue" ? "an issue or pull request" : "a PullRequest"} with the number of ${a[2]}. (repository.${k})`); process.exit(1); }
  if (v === "view") out(k === "pr" ? pr(x) : x);
  else if (v === "comment") { x.comments.push({ id: `C${s.next++}`, author: { login: "me" }, body: stdin(), createdAt: now() }); save(); }
  else if (v === "close") { x.state = "CLOSED"; x.reason = opt("--reason"); save(); }
  else if (v === "merge") {
    const git = (...x) => execFileSync("git", ["-C", `${dir}/origin.git`, "-c", "user.name=t", "-c", "user.email=t@t", ...x], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const head = sha(x.headRefName);
    if (s.mergeFail) { process.stderr.write(s.mergeFail); process.exit(1); }
    if (opt("--match-head-commit") !== head) { process.stderr.write("Head branch was modified. Review and try the merge again."); process.exit(1); }
    git("update-ref", "refs/heads/main", git("commit-tree", git("merge-tree", "--write-tree", "main", head), "-p", "main", "-m", x.title));
    Object.assign(x, { state: "MERGED", headRefOid: head, how: a.find((y) => /^--(squash|merge|rebase)$/.test(y)) });
    save();
  }
  else if (v === "ready") { x.isDraft = false; save(); }
}
