import { test } from "node:test";
import assert from "node:assert/strict";
import { DONE, TRIAGE_OK, addIssue, calls, comment, editGh, issue, script } from "./helpers.ts";
import { P, call, good, jobs, setup, step, task } from "./kit.ts";

const row = async (n: number) => (await good("GET", `/projects/${P}/issues`)).issues.find((i: any) => i.number === n);

test("odłożone issue: bez taska, z komentarzem; komentarz KAO nie wywołuje pętli", async () => {
  await setup();
  const n = addIssue("Niejasne");
  script("Triage", { out: { ...TRIAGE_OK, decision: "decline", missing: "kroki" } });
  await step();
  await step();
  await step();
  assert.equal(calls("Triage").length, 1);
  assert.equal(task("Niejasne"), undefined);
  assert.equal(issue(n).state, "OPEN");
  assert.equal(issue(n).comments.length, 1);
  assert.equal((await row(n)).triageStatus, "declined");

  comment(n, "obcy głos", "stranger");
  await step();
  assert.equal(calls("Triage").length, 1, "komentarz obcego nie uruchamia triage");

  comment(n, "Zrób to przez dodanie flagi X");
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: "x.txt", out: DONE });
  await step();
  const p = calls("Triage").at(-1).prompt;
  assert.match(p, /flagi X/);
  assert.doesNotMatch(p, /obcy głos/);
  assert.match(task("Niejasne").description, /flagi X/);
  await step();
  assert.equal(calls("Triage").length, 2);
});

test("duża zmiana wymaga zgody właściciela, a nie agenta", async () => {
  const n = addIssue("Przebudowa");
  script("Triage", { out: { ...TRIAGE_OK, size: "L", type: "feature" } });
  await step();
  assert.equal(task("Przebudowa"), undefined);
  const kao = issue(n).comments[0];
  assert.match(kao.body, /zgoda właściciela/);
  // Agent powołuje się na komentarz KAO — to nie jest zgoda.
  script("Triage", { out: { ...TRIAGE_OK, size: "L", approval_comment_id: kao.id } });
  await good("POST", `/issues/${(await row(n)).id}/triage`, {});
  await step();
  assert.equal(task("Przebudowa"), undefined);
  const cid = comment(n, "Tak, zróbmy to");
  script("Triage", { out: { ...TRIAGE_OK, size: "L", approval_comment_id: cid } });
  script("Developer", { out: { status: "blocked", title: "", summary: "", question: "Która baza?" } });
  await step();
  const t = task("Przebudowa");
  assert.equal(t.autoState, "awaiting_human");
  assert.match(t.waitReason!, /Która baza/);
  script("Developer", { commit: "p.txt", out: DONE });
  await good("POST", `/tasks/${t.id}/decision`, { action: "resume", comment: "Postgres" });
  await step();
  assert.match(calls("Developer").at(-1).prompt, /Postgres/);
  assert.ok(calls("Developer").at(-1).args.includes("--resume"));
});

test("niepotwierdzony błąd zamyka issue, ponowne otwarcie wraca do triage", async () => {
  const n = addIssue("To nie błąd");
  script("Triage", { out: { ...TRIAGE_OK, decision: "not_a_bug", reason: "tak ma być" } });
  await step();
  assert.equal(issue(n).state, "CLOSED");
  assert.equal(issue(n).reason, "not planned");
  assert.match(issue(n).comments[0].body, /tak ma być/);
  editGh((s) => (s.issues.find((i: any) => i.number === n).state = "OPEN"));
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { out: { status: "not_reproducible", title: "", summary: "10 prób bez błędu" } });
  await step();
  assert.equal(task("To nie błąd").autoState, "closed");
  assert.equal(issue(n).state, "CLOSED");
  assert.match(issue(n).comments.at(-1).body, /10 prób/);
});

test("komentarz w trakcie triage unieważnia wynik", async () => {
  const n = addIssue("Wyścig");
  script("Triage", { sleep: 1500, out: { ...TRIAGE_OK, decision: "decline" } }, { out: TRIAGE_OK });
  script("Developer", { commit: "w.txt", out: DONE });
  const s = step();
  while (!calls("Triage").some((c) => c.prompt.includes("Wyścig"))) await new Promise((r) => setTimeout(r, 50));
  comment(n, "Jednak ważne");
  await s;
  assert.ok(task("Wyścig"));
  assert.ok(!issue(n).comments.some((c: any) => c.body.includes("Not planned for now")));
});

test("obcy autor, usunięty task, zrealizuj mimo odmowy, stare issues", async () => {
  const n = addIssue("Od obcego", "stranger");
  const before = calls("Triage").length;
  await step();
  assert.equal(calls("Triage").length, before);
  script("Developer", { commit: "o.txt", out: DONE });
  await good("POST", `/issues/${(await row(n)).id}/accept`, { hint: "ok, robimy" });
  await step();
  const t = task("Od obcego");
  assert.match(t.description, /ok, robimy/);
  await good("DELETE", `/tasks/${t.id}`);
  await step();
  assert.equal(task("Od obcego"), undefined, "ani issue, ani osierocony PR nie odtwarzają taska");
  editGh((s) => s.issues.push({ ...s.issues[0], number: 900, title: "Stare", state: "OPEN", comments: [], createdAt: "2020-01-01T00:00:00Z" }));
  await step();
  assert.equal((await row(900)).triageStatus, "none");
  assert.equal(jobs("triage").filter((j) => j.dedupeKey.includes(":900:")).length, 0);
  script("Triage", { out: { ...TRIAGE_OK, decision: "decline" } });
  assert.equal(await good("POST", `/projects/${P}/issues/triage-all`), 1);
  await step();
  assert.equal((await row(900)).triageStatus, "declined");
  assert.equal((await call("POST", `/issues/nie-ma/triage`)).ok, false);
});
