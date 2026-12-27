import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { WebSocketServer } from "ws";
import { existsSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "./routes/api.ts";
import { agentRunner } from "./agent/agentRunner.ts";
import { PORT, HOST } from "./config.ts";
import { subscribe } from "./agent/logHub.ts";
import { startDispatcher } from "./team/dispatcher.ts";
import { startMonitor } from "./team/monitor.ts";
import { getJob, readJobLog } from "./team/store.ts";
import { db } from "./db/index.ts";
import { workspaces } from "./db/schema.ts";
import { eq } from "drizzle-orm";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = join(__dirname, "..", "public");
const hasBuild = existsSync(join(PUBLIC_DIR, "index.html"));

const app = new Hono();

app.route("/api", api);
app.get("/health", (c) => c.json({ ok: true }));

// Serwowanie zbudowanego frontendu (produkcja). Ścieżki absolutne — odporne na cwd (npx).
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
  // SPA fallback — każda inna ścieżka zwraca index.html.
  app.get("*", (c) => c.html(readFileSync(join(PUBLIC_DIR, "index.html"), "utf8")));
} else {
  app.get("/", (c) =>
    c.text("agent-board: brak buildu frontendu. Uruchom `npm run dev` (Vite na :5173) albo `npm run build`."),
  );
}

const server = serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  const where = HOST === "0.0.0.0" ? "localhost" : HOST;
  console.log(`\n  agent-board → http://${where}:${info.port} (bind ${HOST})${hasBuild ? "" : "  (API; frontend dev: http://localhost:5173)"}\n`);
});

/* ---------------- WebSocket: terminal na żywo ---------------- */

const wss = new WebSocketServer({ noServer: true });

(server as any).on("upgrade", (req: any, socket: any, head: any) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/ws") {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

wss.on("connection", async (ws, req: any) => {
  const url = new URL(req.url, "http://localhost");
  const workspaceId = url.searchParams.get("workspaceId");
  const jobId = url.searchParams.get("jobId");
  if (jobId && getJob(jobId)) {
    // Przebieg akcji agenta — podgląd tylko do odczytu.
    const out = { send: (data: string) => ws.readyState === ws.OPEN && ws.send(data) };
    out.send(readJobLog(jobId));
    ws.on("close", subscribe(`job:${jobId}`, out));
    return;
  }
  if (!workspaceId) {
    ws.close();
    return;
  }

  const client = { send: (data: string) => ws.readyState === ws.OPEN && ws.send(data) };

  const row = db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
  if (row?.agentId && !row.takenOver) {
    // Workspace agenta: podgląd na żywo, bez startu PTY (terminal dopiero po „Przejmij”).
    client.send(agentRunner.replayFromDb(workspaceId));
    ws.on("close", subscribe(`ws:${workspaceId}`, client));
    return;
  }

  if (!agentRunner.isAlive(workspaceId)) {
    try {
      await agentRunner.startOrResume(workspaceId);
    } catch (e: any) {
      // Sesja niedostępna (np. zarchiwizowany workspace) — pokaż historię z DB do odczytu.
      const replay = agentRunner.replayFromDb(workspaceId);
      if (replay) client.send(replay);
      client.send(`\r\n\x1b[33m[sesja nieaktywna: ${e.message}]\x1b[0m\r\n`);
      ws.close();
      return;
    }
  }

  agentRunner.attach(workspaceId, client);

  ws.on("message", (raw) => {
    let msg: any;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.type === "input") agentRunner.write(workspaceId, msg.data);
    else if (msg.type === "resize") agentRunner.resize(workspaceId, msg.cols, msg.rows);
  });

  ws.on("close", () => agentRunner.detach(workspaceId, client));
});

startDispatcher(startMonitor);
