import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { APPROVE, DONE, REPO, TRIAGE_OK, addIssue, editGh, git, issue, pr, script } from "./helpers.ts";
import { P, call, db, good, jobs, setup, step, task } from "./kit.ts";
import { workspaces } from "../src/db/schema.ts";
import { projectEnv } from "../src/agent/headlessRunner.ts";
import { parseSteps } from "../src/team/steps.ts";
import { phrases } from "../src/team/phrases.ts";

const branches = () => git(REPO, "branch", "--format=%(refname:short)").split("\n");
const use = (id: string, name: string, input: any, extra: any = {}) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] }, ...extra });
const res = (id: string, content: any, is_error = false) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });

function userPr(title: string) {
  const branch = `u-${title}`;
  git(REPO, "push", "-q", "origin", `origin/main:refs/heads/${branch}`);
  let n = 0;
  editGh((s) => {
    n = s.next++;
    s.prs.push({ number: n, title, body: "", author: { login: "me" }, url: `http://gh/${n}`, headRefName: branch, headRefOid: "", baseRefName: "main", isDraft: false, mergeable: "MERGEABLE", statusCheckRollup: [], state: "OPEN", comments: [] });
  });
  return n;
}

test("przy włączaniu użytkownik decyduje o istniejących issues i PR-ach", async () => {
  await setup();
  await good("POST", `/projects/${P}/automation/disable`);
  const n = addIssue("Zastane zgłoszenie");
  editGh((s) => (s.issues[0].createdAt = "2020-01-01T00:00:00Z"));
  const left = userPr("zastany");
  assert.deepEqual(await good("GET", `/projects/${P}/automation/existing`), { issues: 1, prs: 1 });
  await good("POST", `/projects/${P}/automation/enable`, { existingIssues: false, existingPrs: false });
  await step();
  assert.equal(jobs().length, 0, "nic zastanego nie rusza bez zgody");
  assert.deepEqual((await good("GET", `/projects/${P}/issues`)).foreignPrs.map((p: any) => p.number), [left], "pominięty PR można wysłać ręcznie");

  await good("POST", `/projects/${P}/automation/disable`);
  script("Triage", { out: { ...TRIAGE_OK, decision: "decline", reason: "To jest zbyt ogólne i nie wiadomo, co zrobić.", missing: "przykład" } });
  script("Reviewer", { out: { ...APPROVE, summary: "Zmiana jest poprawna i nie psuje zapisu." } });
  await good("POST", `/projects/${P}/automation/enable`, { existingIssues: true, existingPrs: true });
  await new Promise((r) => setTimeout(r, 1500));
  await step();
  assert.equal(jobs("triage").length, 1);
  assert.equal(jobs("review").length, 1);
  const body = issue(n).comments[0].body;
  assert.match(body, /Na razie nie trafia do realizacji/);
  assert.match(body, /Czego potrzeba:\*\* przykład/);
  assert.doesNotMatch(body, /Not planned|What is needed/);
  assert.match(pr(left).comments[0].body, /Reviewer: bez uwag\n[\s\S]*Wersja: /);
});

test("gałąź po review znika lokalnie, a workspace można wznowić", async () => {
  assert.ok(!branches().some((b) => b.startsWith("kao/reviewer-")), branches().join());
  const w = db.select().from(workspaces).all().find((x) => x.agentAction === "review")!;
  assert.equal(w.status, "archived");
  const r = await good("POST", `/workspaces/${w.id}/resume`);
  assert.ok(existsSync(r.worktreePath));
  assert.ok(branches().includes(w.branch));
  git(r.worktreePath, "commit", "-q", "--allow-empty", "-m", "praca użytkownika");
  await good("POST", `/workspaces/${w.id}/archive`);
  const { releaseAgentBranch } = await import("../src/services/workspaceService.ts");
  await releaseAgentBranch(w.id);
  assert.ok(branches().includes(w.branch), "gałąź z niewypchniętą pracą zostaje");
});

test("przebieg akcji: słowa agenta, kroki i ich wyniki", async () => {
  addIssue("Kroki");
  script("Triage", { out: { ...TRIAGE_OK, plan: "krok po kroku" } });
  script("Developer", {
    commit: "k.txt",
    out: DONE,
    events: [
      { type: "assistant", message: { content: [{ type: "text", text: "Uruchamiam testy." }] } },
      use("t1", "Bash", { command: "npm test\n--all" }),
      use("t2", "Read", { file_path: "/x/a.ts" }),
      use("sub", "Read", { file_path: "/x/b.ts" }, { parent_tool_use_id: "t9" }),
      res("t2", [{ type: "text", text: "treść" }]),
      res("t1", "x".repeat(30_000), true),
      use("t3", "StructuredOutput", {}),
    ],
  });
  await step();
  const [a] = await good("GET", `/workspaces/${task("Kroki").autoData!.devWorkspaceId}/activity`);
  assert.equal(a.plan, "krok po kroku");
  assert.equal(a.result.summary, DONE.summary);
  assert.deepEqual(a.steps.map((s: any) => [s.kind, s.title, s.failed]), [
    ["text", "Uruchamiam testy.", false],
    ["tool", "npm test…", true],
    ["tool", "Read /x/a.ts", false],
    ["text", "pracuje Developer", false],
  ]);
  assert.ok(a.steps[1].finishedAt && a.steps[1].more);
  const s = await good("GET", `/steps/${a.steps[1].id}`);
  assert.equal(s.detail, "npm test\n--all");
  assert.ok(s.output.length < 21_000);
  assert.equal((await call("GET", "/steps/999999")).ok, false);
});

test("środowisko agenta nie zawiera ustawień KAO, a język zdań zgadza się z treścią", () => {
  const env = projectEnv({ PATH: "/bin", NODE_ENV: "production", PORT: "3001", HOST: "127.0.0.1", AGENT_BOARD_DATA_DIR: "/d", pm_id: "0", name: "agent-board", HOME: "/h" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/h" });
  assert.equal(projectEnv({ name: "moje" }).name, "moje");
  assert.equal(phrases("naprawiłem błąd").changes, "Poprawki:");
  assert.equal(phrases("Fixed the crash in the parser").changes, "Changes:");
  assert.equal(parseSteps(use("a", "Edit", { file_path: "/w/src/a.ts", old_string: "a", new_string: "b" }), "/w")[0].type, "tool");
  assert.equal((parseSteps(use("a", "Edit", { file_path: "/w/src/a.ts", old_string: "a", new_string: "b" }), "/w")[0] as any).title, "Edited src/a.ts");
});
