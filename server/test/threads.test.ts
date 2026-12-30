import { test } from "node:test";
import assert from "node:assert/strict";
import { APPROVE, CHANGES, DONE, TRIAGE_OK, addIssue, calls, editGh, gh, pr, script } from "./helpers.ts";
import { P, good, jobs, setup, step, task } from "./kit.ts";

// Review as a conversation: a thread for each remark, the author's answer, the reviewer's verdict on it.

const OK = [{ name: "tests", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://github.com/me/app/actions/runs/7/job/7" }];
const remark = (comment: string, v: any = {}) => ({ severity: "suggestion", file: "a.txt", line: 1, comment, ...v });
const found = (...findings: any[]) => ({ out: { ...APPROVE, findings, checked: ["read the tests"] } });
const judge = (...threads: any[]) => ({ out: { ...APPROVE, threads } });
const reply = (id: number, action: string, comment: string) => ({ id, action, comment });
const verdict = (id: number, resolved: boolean, comment: string) => ({ id, resolved, comment });
const open = async (title: string, developer: any[], reviewer: any[]) => {
  addIssue(title);
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: `${title}.txt`, out: DONE }, ...developer);
  script("Reviewer", ...reviewer);
  await step();
  editGh((s) => (s.prs.find((x: any) => x.number === task(title).prNumber).statusCheckRollup = OK));
  await step();
};
const threads = (title: string) => pr(task(title).prNumber!).threads;
const bodies = (t: any) => t.comments.map((c: any) => c.body.split("\n\n<!--")[0]);
const noted = (title: string) => task(title).autoData!.threads;

test("suggestions are answered too: one fixed, one declined, both settled by the Reviewer", async () => {
  await setup({ maxOpenPrs: 50 });
  await open(
    "Rozmowa",
    [{ commit: "x.txt", out: { ...DONE, replies: [reply(1, "fixed", "Added a guard."), reply(2, "declined", "The name is used by the API.")] } }],
    [found(remark("Crashes on null."), remark("Rename it.", { line: 500 })), judge(verdict(1, true, "The guard is there."), verdict(2, true, "Fair."))],
  );
  let l = threads("Rozmowa");
  assert.equal(l.length, 2);
  assert.deepEqual([l[0].path, l[0].line, l[1].line], ["a.txt", 1, null], "a line outside the diff becomes a thread on the file");
  assert.match(l[1].comments[0].body, /`a\.txt:500`/);
  assert.match(bodies(l[0])[1], /Developer · Fixed in [0-9a-f]{7}\*\*\n\nAdded a guard/);
  assert.match(bodies(l[1])[1], /Developer · Not changing/);
  assert.equal(pr(task("Rozmowa").prNumber!).isDraft, true, "not ready while remarks are open");
  assert.match(calls("Reviewer")[0].prompt, /tests: success[\s\S]*\.kao\/ci-7\.log/);
  assert.match(calls("Developer")[1].prompt, /Crashes on null[\s\S]*Remarks to answer: 1, 2/);
  await step();
  l = threads("Rozmowa");
  assert.ok(l.every((t: any) => t.isResolved && t.comments.length === 3));
  assert.match(bodies(l[1])[2], /Reviewer · Accepted\*\*\n\nFair/);
  assert.match(calls("Reviewer")[1].prompt, /Added a guard[\s\S]*since-last-review\.patch/);
  assert.equal(task("Rozmowa").autoState, "awaiting_merge");
  const sums = pr(task("Rozmowa").prNumber!).comments.filter((c: any) => c.body.startsWith("### Reviewer"));
  assert.match(sums[0].body, /2 open, 0 resolved[\s\S]*Checked:[\s\S]*read the tests/);
  assert.match(sums[1].body, /0 open, 2 resolved/);
});

test("nothing to change: the same version goes back to the Reviewer, without a commit", async () => {
  await open("Bez zmian", [{ out: { ...DONE, replies: [reply(1, "declined", "Intended.")] } }], [found(remark("Odd.")), judge(verdict(1, true, "Ok."))]);
  assert.equal(task("Bez zmian").autoState, "awaiting_merge");
  const r = jobs("review").filter((j) => j.taskId === task("Bez zmian").id);
  assert.deepEqual([r.length, new Set(r.map((j) => j.payload.sha)).size], [2, 1]);
  assert.match(calls("Reviewer").at(-1).prompt, /the author has only answered/);
});

test("a dispute goes to the user with both positions; the user's decision reaches both agents", async () => {
  await good("PATCH", `/projects/${P}/automation`, { maxRounds: 1 });
  const no = { out: { ...DONE, replies: [reply(1, "declined", "It is safe.")] } };
  await open("Spór", [no, no], [found(remark("Loses data.", { severity: "blocking" })), judge(verdict(1, false, "Not when it restarts.")), judge(verdict(1, true, "Settled by the owner."))]);
  let t = task("Spór");
  assert.equal(t.autoState, "awaiting_human");
  assert.match(t.waitReason!, /did not agree[\s\S]*Not when it restarts[\s\S]*It is safe/);
  assert.equal(threads("Spór")[0].isResolved, false);
  await good("POST", `/tasks/${t.id}/decision`, { action: "resume", comment: "Leave it as it is" });
  await step();
  assert.match(calls("Developer").at(-1).prompt, /Owner: Leave it as it is/);
  assert.match(calls("Reviewer").at(-1).prompt, /Owner: Leave it as it is/);
  t = task("Spór");
  assert.equal(t.autoState, "awaiting_merge");
  assert.equal(threads("Spór")[0].isResolved, true);
});

test("the user settles a dispute on GitHub: with a comment in the thread or by resolving it", async () => {
  const no = { out: { ...DONE, replies: [reply(1, "declined", "No.")] } };
  await open("Wątek", [no, no], [found(remark("Hm.")), judge(verdict(1, false, "Still.")), judge(verdict(1, false, "I insist.")), judge(verdict(1, false, "Again."))]);
  assert.equal(task("Wątek").autoState, "awaiting_human");
  const edit = (fn: (t: any) => void) => editGh((s) => fn(s.prs.find((x: any) => x.number === task("Wątek").prNumber).threads[0]));
  edit((t) => t.comments.push({ databaseId: 9001, body: "from a stranger", author: { login: "stranger" } }));
  await step();
  assert.equal(task("Wątek").autoState, "awaiting_human", "a stranger's comment changes nothing");
  edit((t) => t.comments.push({ databaseId: 9002, body: "What about restarts?", author: { login: "me" } }));
  await step();
  assert.match(calls("Reviewer").at(-1).prompt, /Owner: What about restarts/);
  assert.doesNotMatch(calls("Reviewer").at(-1).prompt, /stranger/);
  await step();
  assert.equal(task("Wątek").autoState, "awaiting_human");
  const n = calls("Reviewer").length;
  edit((t) => (t.isResolved = true));
  await step();
  assert.equal(task("Wątek").autoState, "awaiting_merge");
  assert.equal(calls("Reviewer").length, n, "no more reviews are needed");
});

test("a remark left without an answer is not published as done", async () => {
  await good("PATCH", `/projects/${P}/automation`, { maxRounds: 3 });
  await open("Cisza", [{ commit: "c1.txt", out: { ...DONE, replies: [] } }], [found(remark("Why?"))]);
  const j = jobs("rework").at(-1)!;
  assert.deepEqual([j.status, j.attempts], ["queued", 1]);
  assert.match(j.error!, /remarks 1 were left without an answer/);
  assert.equal(threads("Cisza")[0].comments.length, 1);
});

test("interrupted publishing does not repeat messages; a place outside the diff still gets a thread", async () => {
  const { db } = await import("./kit.ts");
  const { agentJobs } = await import("../src/db/schema.ts");
  const { eq } = await import("drizzle-orm");
  editGh((s) => (s.threadFail = "HTTP 502"));
  await open("Przerwa", [{ commit: "p2.txt", out: DONE }], [{ out: CHANGES }, { out: { ...APPROVE, findings: [remark("Elsewhere.", { file: "outside.txt", line: 3 })] } }]);
  assert.equal(threads("Przerwa"), undefined);
  editGh((s) => delete s.threadFail);
  const now = () => db.update(agentJobs).set({ notBefore: 0 }).where(eq(agentJobs.status, "publishing")).run();
  now();
  await step();
  assert.equal(noted("Przerwa").filter((t: any) => t.messages[0].text === "napraw").length, 1);
  await step();
  const l = threads("Przerwa");
  assert.equal(l.filter((t: any) => /napraw/.test(t.comments[0].body)).length, 1);
  assert.deepEqual([l[1].path, /`outside\.txt:3`/.test(l[1].comments[0].body)], ["first.txt", true]);
  assert.ok(gh().prs.length);
});

test("the user's own PR: suggestions are threads but do not hold it", async () => {
  const { REPO, git } = await import("./helpers.ts");
  git(REPO, "push", "-q", "origin", "origin/main:refs/heads/moja");
  editGh((s) => s.prs.push({ number: s.next++, title: "Mój PR", body: "", author: { login: "me" }, url: "u", headRefName: "moja", baseRefName: "main", isDraft: false, mergeable: "MERGEABLE", statusCheckRollup: OK, state: "OPEN", comments: [] }));
  script("Reviewer", found(remark("Maybe.")));
  await step();
  assert.equal(task("Mój PR").autoState, "awaiting_merge");
  assert.match(task("Mój PR").waitReason!, /Suggestions still open: 1/);
  assert.equal(threads("Mój PR").length, 1);
});
