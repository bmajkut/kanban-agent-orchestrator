import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { eq } from "drizzle-orm";
import Database from "better-sqlite3";
import { join } from "node:path";
import { agentJobs, workspaces } from "../src/db/schema.ts";
import { APPROVE, DIR, DONE, TRIAGE_OK, addIssue, calls, editGh, gh, git, issue, script } from "./helpers.ts";
import { P, call, db, good, idle, jobs, setup, settle, step, task, tick } from "./kit.ts";
import { pickJobs, recover } from "../src/team/dispatcher.ts";
import { agentRunner } from "../src/agent/agentRunner.ts";
import { runHeadless } from "../src/agent/headlessRunner.ts";
import { canTransition, setApp } from "../src/team/store.ts";
import { summarizeChecks } from "../src/team/github.ts";

const until = async (f: () => unknown) => {
  for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(f(), "warunek nie został spełniony");
};

test("przejścia i checki", () => {
  assert.ok(canTransition("reviewing", "awaiting_merge"));
  assert.ok(!canTransition("closed", "ready"));
  assert.ok(!canTransition("ready", "awaiting_merge"));
  assert.ok(canTransition("testing", "closed"));
  assert.equal(summarizeChecks([]).checks, "none");
  assert.equal(summarizeChecks([{ status: "COMPLETED", conclusion: "SUCCESS" }, { state: "PENDING" }]).checks, "pending");
  assert.equal(summarizeChecks([{ status: "COMPLETED", conclusion: "SKIPPED" }]).checks, "success");
  assert.equal(summarizeChecks([{ state: "ERROR", context: "ci" }]).failed[0].name, "ci");
});

test("runner: zły format, limit czasu z potomkami", async () => {
  await setup();
  const run = (timeoutMs = 10_000) => runHeadless({ runId: "x", cwd: DIR, prompt: "# Your role: X\n", schema: { required: ["a"] }, sessionId: "s", resume: false, permissions: "read", timeoutMs, onText: () => {} });
  script("X", { out: { b: 1 } });
  assert.match((await run()).error!, /expected format/);
  script("X", { sleep: 60_000, out: { a: 1 } });
  const t0 = Date.now();
  assert.match((await run(1000)).error!, /time limit/);
  assert.ok(Date.now() - t0 < 5000);
});

test("stop przerywa i wznawia bez utraty próby; ręczne sesje i ponowny start", async () => {
  addIssue("Stopowane");
  script("Triage", { sleep: 5000, out: TRIAGE_OK }, { out: { ...TRIAGE_OK, decision: "decline" } });
  const s = step();
  await until(() => calls("Triage").length === 1);
  await good("POST", "/team/stop");
  await s;
  const j = jobs("triage")[0];
  assert.equal(j.status, "queued");
  assert.equal(j.attempts, 0);
  assert.equal(pickJobs().length, 0);
  await good("POST", "/team/resume");
  await settle();
  assert.equal(jobs("triage")[0].status, "succeeded");
  assert.ok(calls("Triage")[1].args.includes("--resume"));
});

test("limit subskrypcji wstrzymuje kolejkę do odnowienia bez zużycia próby", async () => {
  const n = addIssue("Limit");
  const reset = Math.floor(Date.now() / 1000) + 3600;
  script("Triage", { limit: reset }, { out: { ...TRIAGE_OK, decision: "decline" } });
  await step();
  const o = await good("GET", "/team/overview");
  assert.equal(o.usagePausedUntil, reset * 1000 + 30_000);
  const j = jobs("triage").at(-1)!;
  assert.deepEqual([j.status, j.attempts], ["queued", 0]);
  assert.equal(pickJobs().length, 0);
  setApp("usage_paused_until", "0");
  await settle();
  assert.equal(issue(n).comments.length, 1);
});

test("trzy porażki kończą się decyzją użytkownika", async () => {
  addIssue("Pech");
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { fail: "bum" }, { fail: "bum" }, { fail: "bum" });
  await step();
  for (let i = 0; i < 2; i++) {
    db.update(agentJobs).set({ notBefore: 0 }).where(eq(agentJobs.status, "queued")).run();
    await settle();
  }
  assert.equal(task("Pech").autoState, "awaiting_human");
  assert.match(task("Pech").waitReason!, /bum/);
});

test("restart w trakcie publikacji nie duplikuje PR, a w trakcie pracy wznawia sesję", async () => {
  addIssue("Restart");
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: "z.txt", out: DONE });
  await step();
  const t = task("Restart");
  const j = jobs("develop").find((x) => x.taskId === t.id)!;
  const n = gh().prs.length;
  // Awaria po utworzeniu PR, a przed zapisaniem wyniku.
  db.update(agentJobs).set({ status: "publishing" }).where(eq(agentJobs.id, j.id)).run();
  await good("PATCH", `/tasks/${t.id}`, {});
  await settle();
  assert.equal(gh().prs.length, n);
  assert.equal(jobs("develop").find((x) => x.id === j.id)!.status, "succeeded");
  // Awaria w trakcie pracy.
  db.update(agentJobs).set({ status: "running", attempts: 1 }).where(eq(agentJobs.id, j.id)).run();
  await recover();
  assert.equal(jobs("develop").find((x) => x.id === j.id)!.status, "queued");
  db.update(agentJobs).set({ status: "succeeded" }).where(eq(agentJobs.id, j.id)).run();
});

test("błąd GitHuba jest widoczny i nie zatrzymuje projektu na stałe", async () => {
  editGh((s) => (s.fail = "HTTP 502"));
  await step();
  assert.match((await good("GET", `/projects/${P}/automation`)).lastError, /502/);
  editGh((s) => delete s.fail);
  await step();
  assert.equal((await good("GET", `/projects/${P}/automation`)).lastError, null);
});

test("przejęcie sesji zatrzymuje agenta i blokuje jego dalsze akcje", async () => {
  addIssue("Przejmij mnie");
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { sleep: 8000, commit: "q.txt", out: DONE });
  script("Reviewer", { out: APPROVE }, { out: APPROVE });
  const s = step();
  await until(() => calls("Developer").some((c) => c.prompt.includes("Przejmij mnie")));
  const t = task("Przejmij mnie");
  const w = db.select().from(workspaces).where(eq(workspaces.taskId, t.id)).get()!;
  await assert.rejects(agentRunner.startOrResume(w.id), /agent action is running/);
  await good("POST", `/workspaces/${w.id}/takeover`);
  await s;
  assert.equal(task("Przejmij mnie").autoState, "awaiting_human");
  assert.equal(db.select().from(workspaces).where(eq(workspaces.id, w.id)).get()!.takenOver, true);
  tick();
  assert.ok(idle());
  script("Developer", { commit: "q.txt", out: DONE });
  await good("POST", `/tasks/${t.id}/decision`, { action: "resume" });
  await step();
  assert.equal(task("Przejmij mnie").autoState, "reviewing");
});

test("limity, etap w użyciu, niezacommitowane zmiany", async () => {
  assert.equal((await call("PATCH", "/team/settings", { maxConcurrency: 0 })).ok, false);
  assert.equal((await call("PATCH", `/projects/${P}/automation`, { stageTodo: "obcy" })).ok, false);
  const empty = (await good("GET", `/projects/${P}/stages`)).find((s: any) => s.name === "Done");
  const r = await call("DELETE", `/stages/${empty.id}`);
  assert.equal(r.ok, false);
  await good("PATCH", `/projects/${P}/automation`, { maxOpenPrs: 1 });
  const n = calls("Developer").length;
  addIssue("Nad limit");
  script("Triage", { out: TRIAGE_OK });
  await step();
  assert.equal(calls("Developer").length, n);
  assert.equal(task("Nad limit").autoState, "ready");
  await good("PATCH", `/projects/${P}/automation`, { maxOpenPrs: 50 });
  script("Developer", { commit: "l.txt", dirty: "smiec.txt", out: DONE });
  await settle();
  assert.match(task("Nad limit").waitReason!, /uncommitted/);
});

test("baza w starym schemacie jest rozszerzana bez utraty danych", () => {
  const dir = join(DIR, "old");
  execFileSync("mkdir", ["-p", dir]);
  const d = new Database(join(dir, "agent-board.db"));
  d.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, repo_path TEXT NOT NULL, default_branch TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE stages (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL);
    CREATE TABLE tasks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, stage_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', priority TEXT NOT NULL DEFAULT 'medium', position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0);
    INSERT INTO projects VALUES ('p','P','/x','main',0); INSERT INTO tasks (id,project_id,stage_id,title) VALUES ('t','p','s','Stary');`);
  d.close();
  const out = execFileSync("node", ["--import", "tsx", "-e", `import("./server/src/db/index.ts").then(({db,schema})=>console.log(JSON.stringify(db.select().from(schema.tasks).all())))`], { env: { ...process.env, AGENT_BOARD_DATA_DIR: dir }, encoding: "utf8" });
  const [t] = JSON.parse(out);
  assert.equal(t.title, "Stary");
  assert.equal(t.autoState, null);
  assert.ok(git(DIR + "/app", "status") !== undefined);
});

test("issue usunięte na GitHubie nie zatrzymuje odczytu PR-ów", async () => {
  await good("PATCH", `/projects/${P}/automation`, { maxOpenPrs: 50 });
  script("Triage", { out: TRIAGE_OK }, { out: { ...TRIAGE_OK, decision: "decline" } });
  script("Developer", { commit: "del.txt", out: DONE });
  script("Reviewer", { out: APPROVE });
  const a = addIssue("Do usunięcia z taskiem");
  await step();
  const b = addIssue("Do usunięcia");
  await step();
  const t = task("Do usunięcia z taskiem");
  editGh((s) => {
    s.issues = s.issues.filter((i: any) => i.number !== a && i.number !== b);
    const p = s.prs.find((x: any) => x.number === t.prNumber);
    s.prs.push({ ...p, number: s.next++, title: "Mój PR", body: "", isDraft: false });
  });
  await step();
  const auto = await good("GET", `/projects/${P}/automation`);
  assert.equal(auto.lastError, null);
  assert.ok(task("Mój PR"), "PR-y są czytane dalej");
  assert.equal(task("Do usunięcia z taskiem").autoState, "closed");
  assert.equal((await good("GET", `/projects/${P}/issues`)).issues.filter((i: any) => [a, b].includes(i.number) && i.state === "open").length, 0);
});
