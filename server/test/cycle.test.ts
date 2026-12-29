import { test } from "node:test";
import assert from "node:assert/strict";
import { APPROVE, CHANGES, DONE, TRIAGE_OK, addIssue, calls, editGh, gh, issue, mergePr, pr, script } from "./helpers.ts";
import { P, good, jobs, setup, step, task } from "./kit.ts";

test("pełna pętla: issue → triage → PR → poprawki → merge → staging → test → zamknięcie", async () => {
  await setup({ stagingDeployCommand: "echo wdrażam $KAO_VERSION", stagingUrl: "http://staging", releaseMinPrs: 1 });
  const n = addIssue("Błąd zapisu");
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: "fix.txt", out: DONE }, { commit: "fix2.txt", out: DONE });
  script("Reviewer", { out: CHANGES }, { out: APPROVE });
  await step();
  let t = task("Błąd zapisu");
  assert.equal(t.autoState, "reviewing");
  assert.equal(t.priority, "high");
  assert.match(pr(t.prNumber!).body, new RegExp(`Refs #${n}`));
  assert.doesNotMatch(pr(t.prNumber!).body, /Closes/);
  assert.equal(pr(t.prNumber!).isDraft, true);

  await step(); // review z uwagami → poprawki → push
  t = task("Błąd zapisu");
  assert.equal(t.rounds, 1);
  assert.equal(calls("Developer").length, 2);
  assert.ok(calls("Developer")[1].args.includes("--resume"), "poprawki w tej samej sesji");
  assert.equal(calls("Developer")[1].cwd, calls("Developer")[0].cwd);
  await step(); // ponowne review → gotowe
  t = task("Błąd zapisu");
  assert.equal(t.autoState, "awaiting_merge");
  assert.equal(pr(t.prNumber!).isDraft, false);
  await step();
  assert.equal(calls("Reviewer").length, 2, "ta sama wersja nie jest sprawdzana dwa razy");

  script("Release", { out: { version: "v1.0.0", changelog: "- poprawka", tester_notes: "zapis" } });
  script("Tester", { out: { summary: "ok", results: [{ issue: n, status: "confirmed", notes: "działa" }], bugs: [{ title: "Nowy błąd", body: "kroki", severity: "high" }] } });
  script("Triage", { out: { ...TRIAGE_OK, decision: "decline", missing: "zrzut ekranu" } });
  mergePr(t.prNumber!);
  await step();
  assert.equal(issue(n).state, "CLOSED");
  assert.equal(issue(n).reason, "completed");
  assert.equal(task("Błąd zapisu").autoState, "closed");
  assert.equal(gh().releases[0].tag, "v1.0.0");
  const rel = task("Release v1.0.0");
  assert.equal(rel.autoState, "awaiting_human");
  assert.match(rel.waitReason!, /production is your decision/);

  await step(); // błąd od Testera przechodzi zwykły triage i zostaje odłożony
  const bug = gh().issues.find((i: any) => i.title === "Nowy błąd");
  assert.equal(bug.state, "OPEN");
  assert.match(bug.comments[0].body, /zrzut ekranu/);
  assert.equal(task("Nowy błąd"), undefined);
  await good("POST", `/tasks/${rel.id}/decision`, { action: "finish" });
  assert.equal(task("Release v1.0.0").autoState, "closed");
  assert.ok(jobs().every((j) => j.status === "succeeded"));
  assert.ok(calls().every((c) => c.apiKey === null), "agent nie dostaje klucza API");
});

test("poprawka niedziałająca na stagingu wraca do Developera, za drugim razem do użytkownika", async () => {
  const n = addIssue("Uparty błąd");
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: "u1.txt", out: DONE }, { commit: "u2.txt", out: DONE });
  script("Reviewer", { out: APPROVE }, { out: APPROVE });
  script("Release", { out: { version: "v1.0.1", changelog: "x", tester_notes: "" } }, { out: { version: "v1.0.2", changelog: "x", tester_notes: "" } });
  const failed = { out: { summary: "źle", results: [{ issue: n, status: "failed", notes: "nadal psuje" }], bugs: [] } };
  script("Tester", failed, failed);
  await step();
  await step();
  mergePr(task("Uparty błąd").prNumber!);
  await step();
  let t = task("Uparty błąd");
  assert.equal(issue(n).state, "OPEN");
  assert.equal(t.autoState, "reviewing");
  assert.match(calls("Developer").at(-1).prompt, /nadal psuje/);
  await step();
  mergePr(task("Uparty błąd").prNumber!);
  await step();
  t = task("Uparty błąd");
  assert.equal(t.autoState, "awaiting_human");
  assert.equal(issue(n).state, "OPEN");
});

test("nieudane wdrożenie: bez ponowienia, bez tagu, ponowienie na polecenie", async () => {
  await good("PATCH", `/projects/${P}/automation`, { stagingDeployCommand: "echo raz >> $FAKE_DIR/deploys; exit 3" });
  addIssue("Drobiazg");
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: "d.txt", out: DONE });
  script("Reviewer", { out: APPROVE });
  script("Release", { out: { version: "v2.0.0", changelog: "x", tester_notes: "" } });
  await step();
  await step();
  mergePr(task("Drobiazg").prNumber!);
  await step();
  const rel = task("Release v2.0.0");
  assert.equal(rel.autoState, "awaiting_human");
  assert.match(rel.waitReason!, /code 3/);
  assert.ok(!gh().releases.some((r: any) => r.tag === "v2.0.0"));
  await assert.rejects(good("POST", `/projects/${P}/release`), /staging is busy/);
  await good("PATCH", `/projects/${P}/automation`, { stagingDeployCommand: "true" });
  script("Release", { out: { version: "v2.0.0", changelog: "x", tester_notes: "" } });
  script("Tester", { out: { summary: "ok", results: [], bugs: [] } });
  await good("POST", `/tasks/${rel.id}/decision`, { action: "resume" });
  await step();
  assert.ok(gh().releases.some((r: any) => r.tag === "v2.0.0"));
  assert.equal(task("Drobiazg").autoState, "awaiting_human", "brak wyniku testu = decyzja użytkownika");
});

test("limit rund, błędne checki, konflikt i zamknięty PR", async () => {
  await good("PATCH", `/projects/${P}/automation`, { maxRounds: 1, stagingDeployCommand: "" });
  addIssue("Rundy");
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: "r1.txt", out: DONE }, { commit: "r2.txt", out: DONE }, { commit: "r3.txt", out: DONE });
  script("Reviewer", { out: APPROVE });
  await step();
  const n = task("Rundy").prNumber!;
  const checks = (v: any[]) => editGh((s) => (s.prs.find((x: any) => x.number === n).statusCheckRollup = v));
  checks([{ status: "IN_PROGRESS", name: "ci" }]);
  await step();
  assert.equal(task("Rundy").autoState, "reviewing");
  const before = calls("Reviewer").length;
  checks([{ status: "COMPLETED", conclusion: "FAILURE", name: "ci" }]);
  await step();
  assert.equal(calls("Reviewer").length, before, "bez review przy błędnych checkach");
  assert.match(calls("Developer").at(-1).prompt, /ci/);
  await step();
  assert.equal(task("Rundy").autoState, "awaiting_human");
  assert.match(task("Rundy").waitReason!, /limit of 1/);
  checks([]);
  await good("POST", `/tasks/${task("Rundy").id}/decision`, { action: "resume", comment: "zrób inaczej" });
  await step();
  assert.match(calls("Developer").at(-1).prompt, /zrób inaczej/);
  await step();
  assert.equal(task("Rundy").autoState, "awaiting_merge");
  editGh((s) => (s.prs.find((x: any) => x.number === n).state = "CLOSED"));
  await step();
  assert.match(task("Rundy").waitReason!, /closed without merging/);
});
