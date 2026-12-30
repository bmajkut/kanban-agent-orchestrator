import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import { Hono } from "hono";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { DIR as dir, REPO as repo, initRepo } from "./helpers.ts";

// Read by config.ts, which is imported (with the rest of the server) in before().
process.env.AGENT_BOARD_MCP_ALLOWED_HOSTS = "board.example";

let events = 0;
let server: ServerType;
let client: Client;
let port: number;

before(async () => {
  initRepo();
  const { api } = await import("../src/routes/api.ts");
  const { mcp } = await import("../src/mcp/server.ts");
  const { onBoardEvent } = await import("../src/events.ts");
  onBoardEvent((e) => e.type === "changed" && events++);
  const app = new Hono().route("/api", api).route("/mcp", mcp);
  await new Promise<void>((resolve) => {
    server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve());
  });
  port = (server.address() as AddressInfo).port;
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
});

after(async () => {
  await client?.close();
  server?.close();
});

async function raw(name: string, args: Record<string, unknown> = {}) {
  const res = await client.callTool({ name, arguments: args });
  return { isError: !!res.isError, text: (res.content as { text: string }[])[0].text };
}
async function call(name: string, args: Record<string, unknown> = {}): Promise<any> {
  const r = await raw(name, args);
  assert.equal(r.isError, false, r.text);
  return JSON.parse(r.text);
}
async function rest(method: string, path: string, body?: unknown) {
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const newProject = (name: string) => call("create_project", { name, repoPath: repo, defaultBranch: "main" });

test("offers only the agreed tools", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "create_project", "create_task", "get_task", "list_projects", "list_stages",
    "list_tasks", "list_workspaces", "move_task", "update_project", "update_task",
  ]);
});

test("projects: create, edit, validate", async () => {
  const p = await newProject("A");
  assert.deepEqual((await call("list_stages", { projectId: p.id })).map((s: any) => s.name), ["Todo", "In Progress", "In Review", "Done"]);
  assert.equal((await call("update_project", { projectId: p.id, name: "A2" })).name, "A2");
  assert.ok((await call("list_projects")).some((x: any) => x.name === "A2" && x.available));
  assert.ok((await raw("update_project", { projectId: p.id, defaultBranch: "missing" })).isError);
  assert.ok((await raw("create_project", { name: "x", repoPath: dir, defaultBranch: "main" })).isError);
  assert.ok((await raw("create_project", { name: "x", repoPath: ".", defaultBranch: "main" })).isError);
  assert.ok((await raw("list_tasks", { projectId: "missing" })).isError);
});

test("tasks: create, edit, move by stage name to the bottom of the column", async () => {
  const p = await newProject("B");
  const first = await call("create_task", { projectId: p.id, title: "first", stage: "In Review" });
  const t = await call("create_task", { projectId: p.id, title: "second", description: "text", priority: "high" });
  assert.equal(t.stageName, "Todo");
  const moved = await call("move_task", { taskId: t.id, stage: "in review" });
  assert.equal(moved.stageName, "In Review");
  assert.ok(moved.position > first.position);
  const updated = await call("update_task", { taskId: t.id, title: "renamed" });
  assert.deepEqual([updated.title, updated.description, updated.priority], ["renamed", "text", "high"]);
  const list = await call("list_tasks", { projectId: p.id, stage: "In Review" });
  assert.deepEqual(list.map((x: any) => x.title), ["first", "renamed"]);
  assert.equal(list[1].description, undefined);
  // REST shows the same state.
  assert.equal((await rest("GET", `/tasks/${t.id}`)).body.data.title, "renamed");
});

test("a stage of another project is rejected over MCP and REST", async () => {
  const a = await newProject("C");
  const b = await newProject("D");
  const foreign = (await call("list_stages", { projectId: b.id }))[1].id;
  const t = await call("create_task", { projectId: a.id, title: "t" });
  const viaMcp = await raw("move_task", { taskId: t.id, stage: foreign });
  assert.ok(viaMcp.isError);
  assert.match(viaMcp.text, /Todo, In Progress, In Review, Done/);
  assert.equal((await rest("PATCH", `/tasks/${t.id}`, { stageId: foreign })).status, 400);
  assert.equal((await rest("POST", `/projects/${a.id}/tasks`, { title: "x", stageId: foreign })).status, 400);
  assert.equal((await call("get_task", { taskId: t.id })).stageId, t.stageId);
  assert.equal((await rest("GET", "/tasks/missing")).status, 404);
});

test("workspaces show their task and worktree path", async () => {
  const p = await newProject("E");
  const t = await call("create_task", { projectId: p.id, title: "ws" });
  // Written directly: creating a workspace through the API would start a real agent.
  const { db } = await import("../src/db/index.ts");
  const { workspaces } = await import("../src/db/schema.ts");
  db.insert(workspaces).values({ id: "ws1", taskId: t.id, name: "ws", branch: "main", worktreePath: repo, baseBranch: "main" }).run();
  const list = await call("list_workspaces", { projectId: p.id });
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].taskId, list[0].worktreePath, list[0].live], [t.id, repo, false]);
  assert.deepEqual(await call("list_workspaces", { taskId: "other" }), []);
});

// node:http, because fetch can't set the Host header.
function statusFor(headers: Record<string, string>): Promise<number> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1", port, path: "/mcp", method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      },
      (res) => { res.resume(); resolve(res.statusCode!); },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("rejects a foreign Host and Origin", async () => {
  assert.equal(await statusFor({}), 200);
  assert.equal(await statusFor({ host: "board.example" }), 200);
  assert.equal(await statusFor({ host: "evil.example" }), 403);
  assert.equal(await statusFor({ origin: "http://evil.example" }), 403);
  assert.equal(await statusFor({ origin: "http://localhost:5174" }), 200);
});

test("a project without a repository; changes notify open browsers, reads and failures do not", async () => {
  let before = events;
  const p = await call("create_project", { name: "Plain" });
  assert.deepEqual([p.repoPath, p.available], [null, true]);
  const t = await call("create_task", { projectId: p.id, title: "x" });
  await call("move_task", { taskId: t.id, stage: "Done" });
  assert.equal(events - before, 3);
  before = events;
  await call("list_tasks", { projectId: p.id });
  assert.ok((await raw("move_task", { taskId: t.id, stage: "Nope" })).isError);
  assert.equal(events, before);
});
