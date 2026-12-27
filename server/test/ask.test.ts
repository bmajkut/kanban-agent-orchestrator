import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { eq } from "drizzle-orm";
import { workspaces } from "../src/db/schema.ts";
import { APPROVE, DONE, REPO, TRIAGE_OK, addIssue, calls, git, issue, mergePr, pr, script } from "./helpers.ts";
import { P, call, db, good, jobs, setup, settle, step, task } from "./kit.ts";

const ws = (id: string) => db.select().from(workspaces).where(eq(workspaces.id, id)).get()!;
let dev = "";

test("pytanie po zakończeniu taska: ta sama rozmowa, tylko odczyt, nic się nie zmienia", async () => {
  await setup();
  const n = addIssue("Gotowe");
  script("Triage", { out: TRIAGE_OK });
  script("Developer", { commit: "g.txt", out: DONE });
  script("Reviewer", { out: APPROVE });
  await step();
  await step();
  dev = task("Gotowe").autoData!.devWorkspaceId;
  script("Developer", { out: { answer: "Bo tak jest prościej." } });
  await good("POST", `/workspaces/${dev}/ask`, { question: "Dlaczego tak?" });
  await settle();
  assert.equal(task("Gotowe").autoState, "awaiting_merge");
  assert.equal(ws(dev).status, "active", "praca w toku — worktree zostaje");

  mergePr(task("Gotowe").prNumber!);
  await step();
  assert.deepEqual([task("Gotowe").autoState, ws(dev).status], ["closed", "archived"]);
  const before = JSON.stringify([issue(n), pr(task("Gotowe").prNumber!)]);
  git(REPO, "branch", "-D", ws(dev).branch); // np. usunięta po merge
  await good("POST", `/projects/${P}/automation/disable`);
  script("Developer", { events: [], out: { answer: "Zmieniłem **g.txt**." } });
  await good("POST", `/workspaces/${dev}/ask`, { question: "Co się zmieniło?" });
  await settle();

  const last = calls("Developer").at(-1);
  assert.equal(last.args[last.args.indexOf("--resume") + 1], ws(dev).agentSessionId);
  assert.ok(last.args.includes("Read,Grep,Glob") && !last.args.includes("--dangerously-skip-permissions"));
  assert.match(last.prompt, /Co się zmieniło\?/);
  assert.match(last.prompt, /merged/);
  const list = await good("GET", `/workspaces/${dev}/activity`);
  assert.deepEqual(list.map((j: any) => [j.kind, j.question, j.result.answer]), [
    ["develop", null, undefined],
    ["ask", "Dlaczego tak?", "Bo tak jest prościej."],
    ["ask", "Co się zmieniło?", "Zmieniłem **g.txt**."],
  ]);
  assert.equal(task("Gotowe").autoState, "closed");
  assert.equal(JSON.stringify([issue(n), pr(task("Gotowe").prNumber!)]), before, "nic nie trafia na GitHuba");
  assert.equal(ws(dev).status, "archived");
  assert.ok(!existsSync(last.cwd), "worktree znika po odpowiedzi");
});

test("nieudane pytanie nie rusza taska; pytanie nie czeka na wolne miejsce", async () => {
  script("Developer", { fail: "awaria" });
  await good("POST", `/workspaces/${dev}/ask`, { question: "Halo?" });
  await settle();
  const j = jobs("ask").at(-1)!;
  assert.deepEqual([j.status, j.error, task("Gotowe").autoState], ["queued", "awaria", "closed"]);

  await good("POST", `/projects/${P}/automation/enable`);
  await good("PATCH", "/team/settings", { maxConcurrency: 1 });
  addIssue("Długie");
  script("Triage", { sleep: 1500, out: { ...TRIAGE_OK, decision: "decline" } });
  script("Developer", { out: { answer: "jestem" } });
  const s = step();
  while (!calls("Triage").some((c) => c.prompt.includes("Długie"))) await new Promise((r) => setTimeout(r, 30));
  await good("POST", `/workspaces/${dev}/ask`, { question: "Teraz?" });
  while (!jobs("ask").some((x) => x.payload.question === "Teraz?" && x.status === "succeeded")) await new Promise((r) => setTimeout(r, 30));
  assert.ok(jobs("triage").some((x) => x.status === "running"), "odpowiedź przyszła, zanim skończył się Triage");
  await s;
});

test("błędne pytania", async () => {
  assert.equal((await call("POST", `/workspaces/${dev}/ask`, { question: "  " })).ok, false);
  assert.equal((await call("POST", `/workspaces/nie-ma/ask`, { question: "x" })).ok, false);
  await good("POST", "/team/stop");
  assert.match((await call("POST", `/workspaces/${dev}/ask`, { question: "x" })).error, /stopped/);
});
