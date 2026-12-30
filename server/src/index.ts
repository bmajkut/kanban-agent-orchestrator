import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { WebSocketServer, type WebSocket } from "ws";
import { existsSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "./routes/api.ts";
import { mcp } from "./mcp/server.ts";
import { agentRunner, type TerminalClient } from "./agent/agentRunner.ts";
import { PORT, HOST } from "./config.ts";
import { db } from "./db/index.ts";
import { projects, workspaces } from "./db/schema.ts";
import { eq } from "drizzle-orm";
import { startupMaintenance } from "./db/maintenance.ts";
import { seedGeneralBoard } from "./services/projectService.ts";
import { ensureWorktreesExcluded } from "./git/gitService.ts";
import { onBoardEvent } from "./events.ts";
import { subscribe } from "./agent/logHub.ts";
import { startDispatcher, stopDispatcher } from "./team/dispatcher.ts";
import { startMonitor } from "./team/monitor.ts";
import { getJob, readJobLog } from "./team/store.ts";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = join(__dirname, "..", "public");
const hasBuild = existsSync(join(PUBLIC_DIR, "index.html"));

startupMaintenance();
seedGeneralBoard();
for (const p of db.select().from(projects).all()) {
  if (p.repoPath) ensureWorktreesExcluded(p.repoPath).catch(() => {});
}

const app = new Hono();

app.route("/api", api);
app.route("/mcp", mcp);
app.get("/health", (c) => c.json({ ok: true }));

// Serve the built frontend (production). Absolute paths — resilient to cwd (npx).
const MIME: Record<string, string> = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

if (hasBuild) {
  app.get("/assets/*", (c) => {
    const rel = c.req.path.replace(/^\/+/, "");
    const file = join(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR) || !existsSync(file)) return c.notFound();
    c.header("content-type", MIME[extname(file)] || "application/octet-stream");
    return c.body(readFileSync(file));
  });
  // SPA fallback — every other path returns index.html (never cached: it names the current assets).
  app.get("*", (c) => {
    c.header("cache-control", "no-cache");
    return c.html(readFileSync(join(PUBLIC_DIR, "index.html"), "utf8"));
  });
} else {
  app.get("/", (c) =>
    c.text("agent-board: no frontend build found. Run `npm run dev` (Vite on :5173) or `npm run build`."),
  );
}

const server = serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  const where = HOST === "0.0.0.0" ? "localhost" : HOST;
  console.log(`\n  agent-board → http://${where}:${info.port} (bind ${HOST})${hasBuild ? "" : "  (API; frontend dev: http://localhost:5173)"}\n`);
  agentRunner.reapOrphans().catch(() => {});
});

/* ---------------- WebSocket ---------------- */
// /ws?workspaceId=…  live terminal: binary frames = terminal output (server → client), text
//                    frames = JSON control messages (state from the server; input/resize from
//                    the client). Connecting never starts an agent — the UI asks for that.
// /ws/events         board events (statuses, changes) as JSON text frames.

const wss = new WebSocketServer({ noServer: true });
const alive = new WeakMap<WebSocket, boolean>();

(server as any).on("upgrade", (req: any, socket: any, head: any) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/ws" && url.pathname !== "/ws/events") {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

// Pings keep idle connections open through proxies (Tailscale Serve) and drop dead ones.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (alive.get(ws) === false) {
      ws.terminate();
      continue;
    }
    alive.set(ws, false);
    ws.ping();
  }
}, 30_000);

wss.on("connection", (ws: WebSocket, req: any) => {
  alive.set(ws, true);
  ws.on("pong", () => alive.set(ws, true));
  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/ws/events") {
    const off = onBoardEvent((event) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(event));
    });
    ws.on("close", off);
    return;
  }

  const sendData = (data: string) => {
    if (data && ws.readyState === ws.OPEN) ws.send(Buffer.from(data, "utf8"), { binary: true });
  };
  const workspaceId = url.searchParams.get("workspaceId");
  const jobId = url.searchParams.get("jobId");
  if (jobId && getJob(jobId)) {
    // Przebieg akcji agenta — podgląd tylko do odczytu.
    sendData(readJobLog(jobId));
    ws.on("close", subscribe(`job:${jobId}`, { send: sendData }));
    return;
  }
  if (!workspaceId) {
    ws.close();
    return;
  }

  const row = db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
  if (row?.agentId && !row.takenOver) {
    // Workspace agenta: podgląd na żywo, bez startu PTY (terminal dopiero po „Przejmij”).
    sendData(agentRunner.replayTail(workspaceId));
    ws.on("close", subscribe(`ws:${workspaceId}`, { send: sendData }));
    return;
  }

  const client: TerminalClient = {
    sendData,
    sendState: (state) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "state", ...state }));
    },
  };
  agentRunner.attach(workspaceId, client);

  ws.on("message", (raw) => {
    let msg: any;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.type === "input" && typeof msg.data === "string") agentRunner.write(workspaceId, msg.data);
    else if (msg.type === "resize") agentRunner.resize(workspaceId, Number(msg.cols), Number(msg.rows));
  });

  ws.on("close", () => agentRunner.detach(workspaceId, client));
});

startDispatcher(startMonitor);

/* ---------------- Shutdown ---------------- */
// Stop every agent (whole process trees) before exiting, so a restart doesn't leave orphaned
// CLIs holding their conversation files. pm2 on Windows can't deliver signals to a fork-mode
// process — with shutdown_with_message it sends a 'shutdown' message instead.

let shuttingDown = false;
function shutdown(why: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`  agent-board: shutting down (${why})`);
  clearInterval(heartbeat);
  try {
    stopDispatcher();
    agentRunner.stopAll();
  } finally {
    for (const ws of wss.clients) ws.terminate();
    (server as any).close?.();
    setTimeout(() => process.exit(0), 300).unref();
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("message", (msg) => {
  if (msg === "shutdown") shutdown("pm2");
});
