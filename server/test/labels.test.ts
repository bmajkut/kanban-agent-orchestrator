import { test } from "node:test";
import assert from "node:assert/strict";
import { APPROVE, CHANGES, DONE, REPO, TRIAGE_OK, addIssue, calls, editGh, gh, git, issue, mergePr, pr, publishPrRefs, script } from "./helpers.ts";
import { P, call, good, jobs, setup, step, task } from "./kit.ts";

const DECLINE = { out: { ...TRIAGE_OK, decision: "decline" } };
const label = (n: number, ...names: string[]) => editGh((s) => ([...s.issues, ...s.prs].find((x: any) => x.number === n).labels = names.map((name) => ({ name }))));
const list = () => good("GET", `/projects/${P}/issues`);
const row = async (n: number) => (await list()).issues.find((i: any) => i.number === n);
const agent = async (role: string) => (await good("GET", `/projects/${P}/agents`)).find((a: any) => a.role === role);
const triaged = (t: string) => calls("Triage").filter((c) => c.prompt.includes(t)).length;
const reviewed = (who: string, n: number) => jobs().filter((j) => j.payload.pr === n && j.payload.sha && j.agentId === who).length;
function userPr(title: string, ...labels: string[]) {
  git(REPO, "push", "-q", "origin", `origin/main:refs/heads/u-${title}`);
  let n = 0;
  editGh((s) => {
    n = s.next++;
    s.prs.push({ number: n, title, body: "", author: { login: "me" }, url: `http://gh/${n}`, headRefName: `u-${title}`, headRefOid: "", baseRefName: "main", isDraft: false, mergeable: "MERGEABLE", statusCheckRollup: [], state: "OPEN", comments: [], labels: labels.map((name) => ({ name })) });
  });
  return n;
}

test("domyślnie zespół rusza tylko issues i PR-y z etykietą", async () => {
  await setup({ labelIssues: true, labelPrs: true });
  assert.deepEqual(gh().labels, ["kao"], "etykieta powstaje w repo");
  script("Triage", DECLINE);
  script("Reviewer", { out: APPROVE });
  const n = addIssue("Prywatne");
  const p = userPr("prywatny");
  await step();
  assert.equal(jobs().length, 0);
  assert.equal((await row(n)).picked, false);
  assert.deepEqual((await list()).foreignPrs.map((x: any) => [x.number, x.reason]), [[p, "label"]]);
  assert.equal(await good("POST", `/projects/${P}/issues/triage-all`), 0);

  label(n, "KAO");
  label(p, "kao");
  await step();
  await step();
  assert.equal(triaged("Prywatne"), 1, "dodanie etykiety uruchamia ocenę raz, bez względu na wielkość liter");
  assert.equal(task("prywatny").autoState, "awaiting_merge");

  label(n);
  editGh((s) => s.issues[0].comments.push({ id: "X1", author: { login: "me" }, body: "jeszcze jedno", createdAt: new Date().toISOString() }));
  await step();
  assert.equal(triaged("Prywatne"), 1, "po zdjęciu etykiety komentarz nic nie uruchamia");
  const stranger = addIssue("Obce", "stranger");
  label(stranger, "kao");
  await step();
  assert.equal(triaged("Obce"), 0, "etykieta nie zastępuje zaufanego autora");
});

test("przekazanie w KAO dodaje etykietę na GitHubie", async () => {
  const n = addIssue("Ręcznie");
  const p = userPr("ręczny");
  script("Triage", DECLINE);
  script("Reviewer", { out: APPROVE });
  await step();
  await good("POST", `/issues/${(await row(n)).id}/triage`, {});
  publishPrRefs();
  await good("POST", `/projects/${P}/prs/${p}/review`);
  assert.ok(!(await list()).foreignPrs.some((x: any) => x.number === p), "PR od razu znika z pominiętych");
  await step();
  await step();
  assert.deepEqual([issue(n).labels, pr(p).labels], [[{ name: "kao" }], [{ name: "kao" }]]);
  assert.equal(triaged("Ręcznie"), 1);
  assert.equal(task("ręczny").autoState, "awaiting_merge");
});

test("agent z własną etykietą: PR użytkownika bez głównego Reviewera", async () => {
  const base = { instruction: "rób", permissions: "read", trigger: "pr_version", output: "pr_comment" };
  const sec = await good("POST", `/projects/${P}/agents`, { ...base, name: "Security", blocking: true, label: "security" });
  const rev = await agent("reviewer");
  script("Security", { out: CHANGES }, { out: APPROVE });
  script("Reviewer", { out: APPROVE });
  const p = userPr("bezpieczny", "security");
  const q = userPr("zwykły", "kao");
  await step();
  assert.deepEqual([reviewed(sec.id, p), reviewed(rev.id, p)], [1, 0]);
  assert.deepEqual([reviewed(sec.id, q), reviewed(rev.id, q)], [0, 1]);
  assert.equal(task("bezpieczny").autoState, "awaiting_human", "uwagi Security zatrzymują PR także bez Reviewera");
  assert.equal(task("zwykły").autoState, "awaiting_merge");

  label(q, "kao", "security");
  await step();
  await step();
  assert.deepEqual([reviewed(sec.id, q), reviewed(rev.id, q)], [1, 1], "etykieta dodana później dołącza brakującego agenta");
  assert.equal(task("zwykły").autoState, "awaiting_merge");

  const info = await good("POST", `/projects/${P}/agents`, { ...base, name: "Info", label: "info" });
  script("Info", { out: CHANGES });
  const r = userPr("informacyjny", "info");
  await step();
  assert.equal(reviewed(info.id, r), 1);
  assert.equal(task("informacyjny").autoState, "awaiting_merge");
  assert.match(task("informacyjny").waitReason!, /No agent has to approve/);
});

test("praca zespołu: Reviewer zawsze, agent z etykietą według issue", async () => {
  const [sec, rev] = [(await good("GET", `/projects/${P}/agents`)).find((a: any) => a.name === "Security"), await agent("reviewer")];
  await good("PATCH", `/agents/${rev.id}`, { label: "moje" });
  const docs = await good("POST", `/projects/${P}/agents`, { name: "Docs", instruction: "rób", permissions: "read", trigger: "merged", output: "report", label: "docs" });
  script("Triage", { out: TRIAGE_OK }, { out: TRIAGE_OK });
  script("Reviewer", { out: APPROVE }, { out: APPROVE });
  script("Developer", { commit: "z1.txt", out: DONE }, { commit: "z2.txt", out: DONE });
  script("Security", { out: APPROVE });
  script("Docs", { out: { report: "r", bugs: [] } });
  const a = addIssue("Zadanie A");
  const b = addIssue("Zadanie B");
  label(a, "kao", "security");
  label(b, "kao", "docs");
  await step();
  await step();
  const [ta, tb] = [task("Zadanie A"), task("Zadanie B")];
  assert.deepEqual([reviewed(rev.id, ta.prNumber!), reviewed(sec.id, ta.prNumber!)], [1, 1]);
  assert.deepEqual([reviewed(rev.id, tb.prNumber!), reviewed(sec.id, tb.prNumber!)], [1, 0]);
  assert.deepEqual([ta.autoState, tb.autoState], ["awaiting_merge", "awaiting_merge"]);
  mergePr(ta.prNumber!);
  mergePr(tb.prNumber!);
  await step();
  assert.equal(jobs().filter((j) => j.agentId === docs.id).length, 1);
});

test("issue od agenta nie potrzebuje etykiety", async () => {
  const n = addIssue("Od Testera", "me", "opis\n\n<!-- kao:agent=tester -->");
  script("Triage", DECLINE);
  await step();
  assert.equal(triaged("Od Testera"), 1);
  assert.equal((await row(n)).picked, true);
});

test("pominięte przy włączaniu rusza dopiero po nowej etykiecie; walidacja", async () => {
  await good("POST", `/projects/${P}/automation/disable`);
  const a = addIssue("Zastane z etykietą");
  const b = addIssue("Zastane bez");
  label(a, "kao");
  const p = userPr("zastany-bez");
  const before = await good("GET", `/projects/${P}/automation/existing`);
  assert.equal(before.prs, 0);
  assert.equal(before.issues, 1);
  await good("POST", `/projects/${P}/automation/enable`, { existingIssues: false, existingPrs: false });
  await step();
  assert.equal(triaged("Zastane"), 0);
  label(b, "kao");
  label(p, "moje");
  script("Triage", DECLINE);
  script("Reviewer", { out: APPROVE });
  await step();
  assert.equal(triaged("Zastane bez"), 1);
  assert.ok(task("zastany-bez"), "brak etykiety przy włączaniu nie blokuje PR na stałe");
  assert.equal((await call("PATCH", `/projects/${P}/automation`, { label: " " })).ok, false);
  assert.equal((await call("PATCH", `/projects/${P}/automation`, { label: "a,b" })).ok, false);
  assert.equal((await good("PATCH", `/agents/${(await agent("developer")).id}`, { label: "x" })).label, null);
});
