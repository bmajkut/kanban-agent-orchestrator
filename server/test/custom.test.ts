import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { agents } from "../src/db/schema.ts";
import { APPROVE, CHANGES, DONE, TRIAGE_OK, addIssue, calls, gh, mergePr, pr, script } from "./helpers.ts";
import { P, call, db, good, jobs, setup, settle, step, task } from "./kit.ts";
import { runSchedules } from "../src/team/dispatcher.ts";
import { lastDue, parseSchedule, validateCustom } from "../src/team/roles.ts";

const base = { instruction: "rób", permissions: "read", trigger: "manual", output: "report" };
const mk = (v: any) => good("POST", `/projects/${P}/agents`, { ...base, ...v });

test("walidacja połączeń i harmonogram", () => {
  assert.equal(validateCustom({ ...base, name: "a" }), null);
  assert.match(validateCustom({ ...base, name: "a", output: "pull_request" })!, /full permissions/);
  assert.match(validateCustom({ ...base, name: "a", trigger: "staging", output: "pull_request", permissions: "full" })!, /not available/);
  assert.match(validateCustom({ ...base, name: "a", blocking: true })!, /can block/);
  assert.match(validateCustom({ ...base, name: "a", trigger: "schedule", schedule: "codziennie" })!, /schedule/);
  assert.equal(parseSchedule("weekly 8 10:00"), null);
  assert.equal(parseSchedule("daily 24:00"), null);
  const now = new Date(2026, 11, 27, 13, 30).getTime(); // niedziela
  assert.equal(lastDue("daily 14:00", now), new Date(2026, 11, 26, 14, 0).getTime());
  assert.equal(lastDue("weekly 1 09:00", now), new Date(2026, 11, 21, 9, 0).getTime());
  assert.equal(lastDue("weekly 7 13:30", now), now);
  assert.equal(lastDue("hourly 6", now), new Date(2026, 11, 27, 12, 0).getTime());
});

test("agent blokujący: wspólna runda uwag, usunięcie przestaje blokować", async () => {
  await setup();
  const sec = await mk({ name: "Security", trigger: "pr_version", output: "pr_comment", blocking: true });
  await mk({ name: "Gadula", trigger: "pr_version", output: "pr_comment" });
  addIssue("Zmiana");
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: "1.txt", out: DONE }, { commit: "2.txt", out: DONE });
  script("Reviewer", { out: CHANGES }, { out: APPROVE });
  script("Security", { out: { ...CHANGES, findings: [{ severity: "blocking", comment: "dziura" }] } });
  script("Gadula", { out: CHANGES }, { out: CHANGES });
  await step();
  await step();
  assert.equal(task("Zmiana").rounds, 1);
  assert.match(calls("Developer")[1].prompt, /from Security[\s\S]*dziura/);
  assert.match(calls("Developer")[1].prompt, /from Reviewer/);
  await good("PATCH", `/agents/${sec.id}`, { enabled: true });
  script("Security", { fail: "awaria" });
  await step();
  assert.equal(task("Zmiana").autoState, "reviewing", "czeka na ponowienie Security");
  await good("DELETE", `/agents/${sec.id}`);
  assert.equal(task("Zmiana").autoState, "awaiting_merge");
  assert.equal(calls("Security").length, 2);
});

test("PR po merge: własny task, review, bez pętli", async () => {
  await mk({ name: "Dokumentalista", trigger: "merged", output: "pull_request", permissions: "full" });
  script("Dokumentalista", { commit: "docs.md", out: { ...DONE, title: "docs" } });
  script("Reviewer", { out: APPROVE });
  script("Gadula", { out: APPROVE });
  mergePr(task("Zmiana").prNumber!);
  await step();
  const t = task("Dokumentalista");
  assert.equal(t.autoState, "reviewing");
  assert.equal(pr(t.prNumber!).title, "docs");
  await step();
  assert.equal(task("Dokumentalista").autoState, "awaiting_merge");
  mergePr(t.prNumber!);
  await step();
  await step();
  assert.equal(calls("Dokumentalista").length, 1);
});

test("harmonogram: jeden raz po przerwie, issues z limitem, ręcznie ze wskazówką", async () => {
  await good("PATCH", `/projects/${P}/automation`, { maxIssuesPerRun: 1 });
  const dep = await mk({ name: "Zależności", trigger: "schedule", schedule: "hourly 1", output: "issues" });
  db.update(agents).set({ scheduleCursor: Date.now() - 10 * 3600_000 }).where(eq(agents.id, dep.id)).run();
  script("Zależności", { out: { report: "r", bugs: [{ title: "drobne", body: "b", severity: "low" }, { title: "krytyczne", body: "b", severity: "critical" }] } }, { out: { report: "r", bugs: [] } });
  runSchedules();
  runSchedules();
  await settle();
  assert.equal(calls("Zależności").length, 1);
  assert.ok(gh().issues.some((i: any) => i.title === "krytyczne"));
  assert.ok(!gh().issues.some((i: any) => i.title === "drobne"));
  await good("POST", `/agents/${dep.id}/run`, { hint: "tylko npm" });
  await settle();
  assert.match(calls("Zależności")[1].prompt, /tylko npm/);
});

test("ochrona ról podstawowych i edycja instrukcji", async () => {
  const list = await good("GET", `/projects/${P}/agents`);
  const dev = list.find((a: any) => a.role === "developer");
  assert.equal((await call("DELETE", `/agents/${dev.id}`)).ok, false);
  const tri = list.find((a: any) => a.role === "triage");
  await good("PATCH", `/agents/${tri.id}`, { instruction: "MOJE ZASADY", trigger: "manual" });
  await good("POST", `/projects/${P}/team`);
  addIssue("Po zmianie");
  script("Triage", { out: { ...TRIAGE_OK, decision: "decline" } });
  await step();
  const c = calls("Triage").at(-1);
  assert.match(c.prompt, /MOJE ZASADY/);
  assert.ok(c.args.includes("Read,Grep,Glob") && !c.args.includes("--dangerously-skip-permissions"));
  assert.ok(jobs().every((j) => !j.error?.includes("undefined")));
});
