import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { APPROVE, DONE, TRIAGE_OK, addIssue, calls, editGh, issue, mergePr, pr, script } from "./helpers.ts";
import { P, call, db, good, jobs, setup, step, task } from "./kit.ts";
import { agentJobs } from "../src/db/schema.ts";
import { choose, kindOf } from "../src/team/schedule.ts";
import { setApp } from "../src/team/store.ts";

// Balance between finishing, starting and assessing work, and what counts as work.

let n = 0;
const job = (kind: string, v: any = {}) => ({ id: `j${++n}`, projectId: P, agentId: "a", kind, status: "queued", payload: {}, createdAt: n, notBefore: 0, dedupeKey: `k${n}`, ...v }) as any;
const kinds = (l: any[]) => l.map((j) => j.kind);
const limits = async (all: number, project: number) => {
  await good("PATCH", "/team/settings", { maxConcurrency: all });
  await good("PATCH", `/projects/${P}/automation`, { maxOpenPrs: project });
};
const busy = (kind: string, status = "running", v: any = {}) => db.insert(agentJobs).values({ ...job(kind), status, ...v }).run();
const clear = () => db.delete(agentJobs).run();

test("a flood of new issues does not stop the other work", async () => {
  await setup();
  await limits(4, 4);
  const flood = Array.from({ length: 40 }, () => job("triage"));
  const l = [...flood, job("develop"), job("develop"), job("develop"), job("rework"), job("review")];
  assert.deepEqual(kinds(choose(l, () => true)), ["rework", "review", "triage", "develop"]);
  await limits(2, 4);
  assert.deepEqual(kinds(choose(l, () => true)), ["rework", "review"]);
  assert.deepEqual(kinds(choose([...flood, job("develop"), job("develop")], () => true)), ["triage", "develop"], "Triage goes on alongside");
  busy("triage");
  assert.deepEqual(kinds(choose([...flood, job("develop")], () => true)), ["develop"]);
  assert.deepEqual(kinds(choose(flood, () => true)), ["triage"], "free places are not wasted");
  assert.deepEqual(kinds(choose([...flood, job("develop")], (j) => j.kind === "triage")), ["triage"], "also when the other work cannot start");
  clear();
});

test("with one place new tasks and Triage take turns; the project limit applies too", async () => {
  await limits(1, 4);
  const l = [job("triage"), job("triage"), job("develop")];
  busy("triage", "succeeded", { startedAt: 1 });
  assert.deepEqual(kinds(choose(l, () => true)), ["develop"]);
  busy("develop", "succeeded", { startedAt: 2 });
  assert.deepEqual(kinds(choose(l, () => true)), ["triage"]);
  clear();
  await limits(5, 2);
  busy("develop");
  assert.equal(choose([job("develop"), job("develop")], () => true).length, 1);
  assert.equal(kindOf(job("custom", { payload: { sha: "x" } })), "finish");
  assert.equal(kindOf(job("custom")), "new");
  clear();
});

test("PRs waiting for a merge take no place; Finish after a merge does not skip the rest", async () => {
  await limits(1, 1);
  script("Triage", { out: TRIAGE_OK }, { out: TRIAGE_OK });
  script("Developer", { commit: "p1.txt", out: DONE }, { commit: "p2.txt", out: DONE });
  script("Reviewer", { out: APPROVE }, { out: APPROVE });
  const a = addIssue("Pierwszy");
  await step();
  await step();
  assert.equal(task("Pierwszy").autoState, "awaiting_merge");
  const b = addIssue("Kolejny");
  await step();
  await step();
  assert.equal(task("Kolejny").autoState, "awaiting_merge");

  const decide = (title: string, action: string) => call("POST", `/tasks/${task(title).id}/decision`, { action });
  assert.match((await decide("Pierwszy", "merged")).error, /not merged on GitHub yet/);
  mergePr(task("Pierwszy").prNumber!);
  assert.equal((await decide("Pierwszy", "finish")).ok, true);
  assert.ok(task("Pierwszy").mergedAt);
  assert.deepEqual([task("Pierwszy").autoState, issue(a).state, issue(a).reason], ["closed", "CLOSED", "completed"]);
  mergePr(task("Kolejny").prNumber!);
  assert.equal((await decide("Kolejny", "merged")).ok, true);
  assert.equal(issue(b).state, "CLOSED");
});

test("rounds used before an approval do not count after a conflict", async () => {
  await good("PATCH", `/projects/${P}/automation`, { maxRounds: 1 });
  const fix = (f: string) => ({ commit: f, out: DONE });
  const remark = { out: { ...APPROVE, findings: [{ severity: "blocking", file: "a.txt", comment: "new one" }] } };
  script("Triage", { out: TRIAGE_OK });
  script("Developer", fix("r1.txt"), fix("r2.txt"), fix("r3.txt"), fix("r4.txt"));
  script("Reviewer", remark, { out: APPROVE }, remark, remark);
  addIssue("Rundy");
  for (let i = 0; i < 3; i++) await step();
  assert.deepEqual([task("Rundy").autoState, task("Rundy").rounds], ["awaiting_merge", 0]);
  const set = (v: string) => editGh((s) => (s.prs.find((x: any) => x.number === task("Rundy").prNumber).mergeable = v));
  set("CONFLICTING");
  await step();
  set("MERGEABLE");
  await step();
  assert.equal(calls("Developer").filter((c) => c.prompt.includes("Rundy")).length, 4, "the new remark still goes to the Developer");
  await step();
  assert.equal(task("Rundy").autoState, "awaiting_human");
  await good("PATCH", `/projects/${P}/automation`, { maxRounds: 3 });
});

test("a change requested in the workspace, and what a waiting task says", async () => {
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: "c1.txt", out: DONE }, { commit: "c2.txt", out: DONE });
  script("Reviewer", { out: APPROVE }, { out: APPROVE });
  addIssue("Konflikt");
  await step();
  await step();
  const t = task("Konflikt");
  const ws = t.autoData!.devWorkspaceId;
  setApp("usage_paused_until", String(Date.now() + 3600_000));
  editGh((s) => (s.prs.find((x: any) => x.number === t.prNumber).mergeable = "CONFLICTING"));
  await step();
  const seen = async () => (await good("GET", `/projects/${P}/tasks`)).find((x: any) => x.id === t.id).queue;
  assert.deepEqual([(await seen()).what, (await seen()).hold, (await seen()).ahead], ["conflict with the base branch", "limit", 0]);
  await good("POST", `/workspaces/${ws}/change`, { text: "keep both lists" });
  assert.equal(jobs("rework").filter((j) => j.taskId === t.id).length, 1, "joins the fix that already waits");
  setApp("usage_paused_until", "0");
  editGh((s) => (s.prs.find((x: any) => x.number === t.prNumber).mergeable = "MERGEABLE"));
  await step();
  await step();
  assert.match(calls("Developer").at(-1).prompt, /conflicts with main[\s\S]*keep both lists/);
  assert.equal(task("Konflikt").autoState, "awaiting_merge");
  assert.equal(await seen(), undefined);

  script("Developer", { commit: "c3.txt", out: DONE });
  await good("POST", `/workspaces/${ws}/change`, { text: "rename it" });
  assert.equal((await call("POST", `/workspaces/${ws}/change`, { text: " " })).ok, false);
  await step();
  assert.match(calls("Developer").at(-1).prompt, /rename it/);
  assert.ok(pr(t.prNumber!));
  db.update(agentJobs).set({ status: "succeeded" }).where(eq(agentJobs.status, "queued")).run();
});
