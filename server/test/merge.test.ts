import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { APPROVE, DONE, REPO, TRIAGE_OK, addIssue, editGh, gh, git, issue, pr, script } from "./helpers.ts";
import { P, call, good, setup, step, task } from "./kit.ts";
import { isProtected } from "../src/team/merge.ts";

const OK = [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }];
const checks = (n: number, c: any[]) => editGh((s) => (s.prs.find((x: any) => x.number === n).statusCheckRollup = c));
const merges = () => gh().prs.filter((x: any) => x.how);
// Issue → PR zespołu; checki ustawiamy ręcznie przed review.
async function teamPr(title: string, file: string, c = OK) {
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: file, out: DONE });
  script("Reviewer", { out: APPROVE });
  const n = addIssue(title);
  mkdirSync(join(REPO, dirname(file)), { recursive: true });
  editGh((s) => (s.newChecks = c));
  await step();
  const t = task(title);
  checks(t.prNumber!, c);
  await step();
  return { n, pr: t.prNumber! };
}
const auto = (v: any) => good("PATCH", `/projects/${P}/automation`, v);

test("domyślnie nic nie jest scalane; po włączeniu także czekające PR-y zespołu, ale nie PR użytkownika", async () => {
  await setup({ maxOpenPrs: 50 });
  assert.equal((await good("GET", `/projects/${P}/automation`)).autoMerge, "");
  const a = await teamPr("Pierwszy", "one.txt");
  assert.equal(task("Pierwszy").autoState, "awaiting_merge");
  await step();
  assert.equal(merges().length, 0);

  git(REPO, "push", "-q", "origin", "origin/main:refs/heads/moja");
  let mine = 0;
  editGh((s) => s.prs.push({ number: (mine = s.next++), title: "Mój", body: "", author: { login: "me" }, url: "u", headRefName: "moja", baseRefName: "main", isDraft: false, mergeable: "MERGEABLE", statusCheckRollup: OK, state: "OPEN", comments: [] }));
  script("Reviewer", { out: APPROVE });
  await auto({ autoMerge: "squash" });
  await step();
  await step();
  assert.deepEqual(merges().map((x: any) => [x.number, x.how]), [[a.pr, "--squash"]]);
  assert.equal(task("Pierwszy").autoState, "closed");
  assert.equal(issue(a.n).state, "CLOSED");
  assert.match(git(REPO, "ls-tree", "--name-only", "origin/main"), /one\.txt/);
  assert.deepEqual([task("Mój").autoState, pr(mine).state], ["awaiting_merge", "OPEN"]);
});

test("cały cykl sam: scalenie zaraz po review", async () => {
  const a = await teamPr("Drugi", "two.txt");
  assert.equal(pr(a.pr).state, "MERGED");
  assert.equal(task("Drugi").autoState, "closed");
});

test("zastrzeżone pliki, brak checków, szkic i obcy commit czekają na użytkownika", async () => {
  await auto({ mergeHold: "held*, infra/" });
  const held = await teamPr("Zastrzeżony", "held.txt");
  assert.match(task("Zastrzeżony").waitReason!, /waiting for your merge: it changes held\.txt/);

  const none = await teamPr("Bez checków", "three.txt", []);
  assert.match(task("Bez checków").waitReason!, /no checks/);
  checks(none.pr, [{ name: "ci", status: "IN_PROGRESS" }]);
  editGh((s) => (s.prs.find((x: any) => x.number === none.pr).isDraft = true));
  await step();
  checks(none.pr, OK);
  await step();
  assert.match(task("Bez checków").waitReason!, /draft/);
  assert.deepEqual([pr(held.pr).state, pr(none.pr).state], ["OPEN", "OPEN"]);

  // Odmowa GitHuba nie zatrzymuje cyklu i jest ponawiana.
  editGh((s) => {
    s.prs.find((x: any) => x.number === none.pr).isDraft = false;
    s.mergeFail = "Pull request is not mergeable: the base branch policy prohibits the merge.";
  });
  await step();
  assert.match(task("Bez checków").waitReason!, /Merging failed: .*policy/);
  assert.equal((await good("GET", `/projects/${P}/automation`)).lastError, null);
  await good("POST", "/team/stop");
  editGh((s) => delete s.mergeFail);
  await good("POST", `/projects/${P}/sync`);
  assert.equal(pr(none.pr).state, "OPEN", "„Stop all” wstrzymuje też merge");
  await good("POST", "/team/resume");
  // Nowy commit po review: najpierw ponowne review, dopiero potem merge.
  const branch = pr(none.pr).headRefName;
  git(REPO, "fetch", "-q", "origin");
  const extra = git(REPO, "commit-tree", `origin/${branch}^{tree}`, "-p", `origin/${branch}`, "-m", "dopisek");
  git(REPO, "push", "-q", "origin", `${extra}:refs/heads/${branch}`);
  script("Reviewer", { out: { ...APPROVE, verdict: "request_changes" } });
  script("Developer", { out: { status: "blocked", title: "", summary: "", question: "?" } });
  await step();
  assert.equal(pr(none.pr).state, "OPEN");
});

test("PR agenta działającego po merge czeka na użytkownika", async () => {
  await good("POST", `/projects/${P}/agents`, { name: "Docs", instruction: "rób", permissions: "full", trigger: "merged", output: "pull_request" });
  script("Docs", { commit: "docs.md", out: { ...DONE, title: "docs" } });
  await teamPr("Wyzwalacz", "four.txt");
  script("Reviewer", { out: APPROVE });
  await step();
  const n = task("Docs").prNumber!;
  await step();
  assert.equal(pr(n).state, "OPEN");
  assert.match(task("Docs").waitReason!, /runs after merges/);
});

test("wzorce plików i walidacja", async () => {
  const hold = ".github/, deployment/, migrations/, CLAUDE.md, Dockerfile*, .env*, src/pay/*.ts";
  for (const f of [".github/workflows/ci.yml", "libs/db/migrations/1/x.sql", "docs/CLAUDE.md", "deployment/Dockerfile.api", "app/.env.example", "src/pay/a.ts"]) assert.ok(isProtected(f, hold), f);
  for (const f of ["src/migrations.ts", "src/app.ts", "lib/src/pay/a.ts", "github/x"]) assert.ok(!isProtected(f, hold), f);
  assert.ok(!isProtected("a.ts", " , "));
  assert.equal((await call("PATCH", `/projects/${P}/automation`, { autoMerge: "force" })).ok, false);
});
