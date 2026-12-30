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
} else if (k === "api" && /\/actions\/jobs\//.test(v)) out({ steps: s.ci?.[v.split("/").at(-1)] ? [] : [{ name: "test" }] });
else if (k === "api" && /\/annotations$/.test(v)) out([{ message: s.ci[v.split("/").at(-2)] }]);
else if (k === "run") { if (v === "rerun") { (s.reruns ??= []).push(a[2]); save(); } else out(a.includes("--log") ? "full log: 12 passed" : "log: expected 1, got 2"); }
else if (k === "api" && v === "graphql") {
  const o = Object.fromEntries(a.flatMap((x, i) => (x === "-f" || x === "-F" ? [[a[i + 1].split("=")[0], a[i + 1].slice(a[i + 1].indexOf("=") + 1)]] : [])));
  if (o.query.startsWith("mutation")) { s.prs.flatMap((p) => p.threads ?? []).find((t) => t.id === o.id).isResolved = true; save(); out({}); }
  else { // pages of one thread, to exercise paging
    const l = s.prs.find((p) => p.number === Number(o.n)).threads ?? [], i = Number(o.after ?? 0);
    out({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: i + 1 < l.length, endCursor: String(i + 1) }, nodes: l.slice(i, i + 1).map((t) => ({ ...t, comments: { nodes: t.comments } })) } } } } });
  }
} else if (k === "api" && /\/files\?/.test(v)) out([{ filename: "first.txt" }]);
else if (k === "api" && /\/pulls\/\d+\/comments/.test(opt("POST") ?? "")) {
  const [, n, , id] = opt("POST").match(/pulls\/(\d+)\/comments(\/(\d+)\/replies)?$/), b = JSON.parse(stdin());
  if (s.threadFail) { process.stderr.write(s.threadFail); process.exit(1); }
  if ((b.line ?? 0) > 100 || b.path === "outside.txt") { process.stderr.write("gh: Validation Failed (HTTP 422)"); process.exit(1); }
  const p = s.prs.find((x) => x.number === Number(n)), c = { databaseId: s.next++, body: b.body, author: { login: "me" } };
  if (id) p.threads.find((t) => t.comments[0].databaseId === Number(id)).comments.push(c);
  else (p.threads ??= []).push({ id: `T${s.next++}`, isResolved: false, path: b.path, line: b.line ?? null, comments: [c] });
  save(); out({ id: c.databaseId });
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
