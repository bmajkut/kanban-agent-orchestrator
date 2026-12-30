import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { tasks } from "../src/db/schema.ts";
import { APPROVE, CHANGES, DIR, DONE, REPO, TRIAGE_OK, addIssue, calls, editGh, gh, git, script } from "./helpers.ts";
import { P, db, good, jobs, setup, step, task } from "./kit.ts";

// What happens to a PR after it is opened: CI that cannot start, conflicts, waiting that ends on its own.

const ci = (id: number, conclusion: string | null) => [{ status: conclusion ? "COMPLETED" : "IN_PROGRESS", conclusion, name: "main", detailsUrl: `https://github.com/me/app/actions/runs/${id}/job/${id}` }];
const set = (title: string, v: any) => editGh((s) => Object.assign(s.prs.find((x: any) => x.number === task(title).prNumber), v));
const open = async (title: string, ...developer: any[]) => {
  addIssue(title);
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: `${title}.txt`, out: DONE }, ...developer);
  await step();
  assert.equal(task(title).autoState, "reviewing");
};
const reviews = (title: string) => jobs("review").filter((j) => j.taskId === task(title).id);
const data = (title: string, v: any) => db.update(tasks).set({ autoData: { ...task(title).autoData, ...v } }).where(eq(tasks.id, task(title).id)).run();
const BILLING = "The job was not started because recent account payments have failed";

test("CI that could not start: the review goes on, no rework, checks are retried", async () => {
  await setup({ autoMerge: "squash", maxOpenPrs: 50 });
  await open("Billing");
  editGh((s) => (s.ci = { 11: BILLING }));
  set("Billing", { statusCheckRollup: ci(11, "FAILURE") });
  script("Reviewer", { out: APPROVE });
  await step();
  let t = task("Billing");
  assert.equal(calls("Developer").length, 1, "nothing to fix in the code");
  assert.equal(t.rounds, 0);
  assert.equal(t.autoState, "awaiting_merge");
  assert.match(t.waitReason!, /did not run.*payments have failed/);
  assert.match(calls("Reviewer").at(-1).prompt, /CI could not start/);
  assert.equal(gh().reruns, undefined, "not right away");
  data("Billing", { ciRetry: { ...t.autoData!.ciRetry, at: Date.now() - 3601_000 } });
  await step();
  await step();
  assert.deepEqual(gh().reruns, ["11"], "once per interval");
  assert.equal(task("Billing").autoState, "awaiting_merge", "never merged without green checks");
  set("Billing", { statusCheckRollup: ci(12, "SUCCESS") });
  await step();
  t = task("Billing");
  assert.equal(t.mergedAt !== null, true, "merged once the checks are green");
  assert.equal(calls("Reviewer").length, 1);
  await good("PATCH", `/projects/${P}/automation`, { autoMerge: "" });
});

test("a real failure reaches the Developer with its log; green checks end the waiting", async () => {
  await open("Czerwony", { out: { status: "blocked", title: "x", summary: "x", question: "rerun?" } });
  set("Czerwony", { statusCheckRollup: ci(21, "FAILURE") });
  await step();
  assert.match(calls("Developer").at(-1).prompt, /expected 1, got 2/);
  assert.equal(task("Czerwony").autoState, "awaiting_human");
  await step();
  assert.equal(task("Czerwony").autoState, "awaiting_human", "nothing changed, so it still waits");
  script("Reviewer", { out: APPROVE });
  set("Czerwony", { statusCheckRollup: ci(22, "SUCCESS") });
  await step();
  await step();
  assert.equal(task("Czerwony").autoState, "awaiting_merge");
});

test("resuming a task with the same failure gives it to the Developer again", async () => {
  const blocked = { out: { status: "blocked", title: "x", summary: "x", question: "?" } };
  await open("Ponów", blocked, blocked);
  set("Ponów", { statusCheckRollup: ci(31, "FAILURE") });
  await step();
  const n = calls("Developer").length;
  await good("POST", `/tasks/${task("Ponów").id}/decision`, { action: "resume" });
  await step();
  assert.equal(calls("Developer").length, n + 1);
});

test("a conflict of an approved PR goes back to the Developer without using up rounds", async () => {
  await good("PATCH", `/projects/${P}/automation`, { maxRounds: 1 });
  await open("Konflikt", { commit: "k2.txt", out: DONE }, { commit: "k3.txt", out: DONE });
  script("Reviewer", { out: APPROVE }, { out: APPROVE }, { out: APPROVE });
  await step();
  for (let i = 0; i < 2; i++) {
    assert.equal(task("Konflikt").autoState, "awaiting_merge");
    set("Konflikt", { mergeable: "CONFLICTING" });
    await step();
    assert.match(calls("Developer").at(-1).prompt, /conflicts with main/);
    set("Konflikt", { mergeable: "MERGEABLE" });
    await step();
  }
  assert.equal(task("Konflikt").autoState, "awaiting_merge");
  assert.equal(task("Konflikt").rounds, 0);
  assert.equal(reviews("Konflikt").length, 3, "each new version is reviewed");
});

test("review findings wait for the user until someone pushes a new version", async () => {
  await good("PATCH", `/projects/${P}/automation`, { maxRounds: 1 });
  await open("Uwagi", { out: { status: "blocked", title: "x", summary: "x", question: "which one?" } });
  script("Reviewer", { out: CHANGES }, { out: APPROVE });
  await step();
  await step();
  assert.equal(task("Uwagi").autoState, "awaiting_human");
  assert.equal(reviews("Uwagi").length, 1);
  const wt = join(DIR, "human");
  const branch = gh().prs.find((x: any) => x.number === task("Uwagi").prNumber).headRefName;
  git(REPO, "fetch", "-q", "origin");
  git(REPO, "worktree", "add", "-q", "--detach", wt, `origin/${branch}`);
  writeFileSync(join(wt, "human.txt"), "x");
  git(wt, "add", "-A");
  git(wt, "commit", "-qm", "human fix");
  git(wt, "push", "-q", "origin", `HEAD:${branch}`);
  await step();
  await step();
  assert.equal(task("Uwagi").autoState, "awaiting_merge");
  assert.equal(task("Uwagi").rounds, 0);
});

test("a reopened PR is reviewed again; checks that hang do not hold the review forever", async () => {
  await open("Wraca");
  set("Wraca", { statusCheckRollup: ci(41, null) });
  await step();
  assert.equal(reviews("Wraca").length, 0);
  assert.match(task("Wraca").waitReason!, /when the checks finish/);
  set("Wraca", { state: "CLOSED" });
  await step();
  assert.match(task("Wraca").waitReason!, /closed without merging/);
  set("Wraca", { state: "OPEN" });
  await step();
  assert.equal(task("Wraca").autoState, "reviewing");
  data("Wraca", { pending: { ...task("Wraca").autoData!.pending, since: Date.now() - 31 * 60_000 } });
  script("Reviewer", { out: APPROVE });
  await step();
  assert.equal(task("Wraca").autoState, "awaiting_merge");
  assert.match(task("Wraca").waitReason!, /still running/);
  set("Wraca", { statusCheckRollup: ci(41, "SUCCESS") });
  await step();
  assert.equal(task("Wraca").waitReason, "PR ready — waiting for your merge");
});
