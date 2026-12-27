import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { workspaces, terminalLogs, tasks } from "../db/schema.ts";
import { YOLO } from "../config.ts";
import { isLocked } from "./sessionLocks.ts";

const require = createRequire(import.meta.url);
// node-pty jest CJS — ładujemy przez require dla pewnej interoperacyjności.
const pty = require("node-pty") as typeof import("node-pty");

export type RuntimeStatus = "idle" | "running" | "waiting-for-input" | "exited";

type Client = {
  send: (data: string) => void;
};

const MAX_BUFFER = 256 * 1024; // cap bufora replay per workspace
const QUIET_MS = 3000; // brak outputu => waiting-for-input (heurystyka)

interface PtySession {
  workspaceId: string;
  proc: import("node-pty").IPty;
  buffer: string;
  clients: Set<Client>;
  status: RuntimeStatus;
  quietTimer?: NodeJS.Timeout;
  pendingLog: string;
  flushTimer?: NodeJS.Timeout;
}

class AgentRunner {
  private sessions = new Map<string, PtySession>();

  isAlive(workspaceId: string): boolean {
    return this.sessions.has(workspaceId);
  }

  getStatus(workspaceId: string): RuntimeStatus | null {
    return this.sessions.get(workspaceId)?.status ?? null;
  }

  // Uruchamia nową sesję (generuje --session-id) albo wznawia istniejącą (--resume).
  async startOrResume(workspaceId: string): Promise<void> {
    if (this.sessions.has(workspaceId)) return;

    const ws = db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
    if (!ws) throw new Error("workspace not found");
    if (isLocked(workspaceId)) throw new Error("w tym workspace trwa akcja agenta");
    if (ws.agentId && !ws.takenOver) throw new Error("to workspace agenta — użyj „Przejmij”");
    if (!ws.worktreePath) throw new Error("workspace has no worktree on disk (archived?)");

    let sessionId = ws.agentSessionId;
    const args: string[] = [];
    // YOLO: brak potwierdzeń (auto-trust katalogu + wszystkie narzędzia).
    if (YOLO) args.push("--dangerously-skip-permissions");
    if (sessionId) {
      // Wznowienie istniejącej sesji — bez ponownego seedowania promptem.
      args.push("--resume", sessionId);
    } else {
      sessionId = randomUUID();
      args.push("--session-id", sessionId);
      db.update(workspaces).set({ agentSessionId: sessionId }).where(eq(workspaces.id, workspaceId)).run();
      // Pierwszy prompt nowej sesji = opis taska (pozycyjny argument claude).
      const task = db.select().from(tasks).where(eq(tasks.id, ws.taskId)).get();
      const desc = task?.description?.trim();
      if (desc) args.push(desc);
    }

    const proc = pty.spawn("claude", args, {
      name: "xterm-256color",
      cols: 80,
      rows: 24,
      cwd: ws.worktreePath,
      env: { ...process.env, TERM: "xterm-256color" } as { [k: string]: string },
    });

    const session: PtySession = {
      workspaceId,
      proc,
      buffer: "",
      clients: new Set(),
      status: "running",
      pendingLog: "",
    };
    this.sessions.set(workspaceId, session);
    this.setStatus(session, "running");

    proc.onData((data) => {
      session.buffer = (session.buffer + data).slice(-MAX_BUFFER);
      for (const c of session.clients) c.send(data);
      this.queueLog(session, data);
      this.markActive(session);
    });

    proc.onExit(() => {
      this.flushLog(session);
      if (session.quietTimer) clearTimeout(session.quietTimer);
      this.setStatusInDb(workspaceId, "exited");
      session.status = "exited";
      for (const c of session.clients) c.send("\r\n\x1b[2m[sesja zakończona]\x1b[0m\r\n");
      this.sessions.delete(workspaceId);
    });
  }

  attach(workspaceId: string, client: Client): void {
    const session = this.sessions.get(workspaceId);
    if (!session) return;
    // Replay bufora — żeby po reconnect/odświeżeniu nie było pustego ekranu.
    if (session.buffer) client.send(session.buffer);
    session.clients.add(client);
  }

  // Replay z DB, gdy sesja nie jest w pamięci (np. po restarcie serwera, exited).
  replayFromDb(workspaceId: string): string {
    const rows = db.select().from(terminalLogs).where(eq(terminalLogs.workspaceId, workspaceId)).all();
    return rows.map((r) => r.chunk).join("").slice(-MAX_BUFFER);
  }

  detach(workspaceId: string, client: Client): void {
    this.sessions.get(workspaceId)?.clients.delete(client);
  }

  write(workspaceId: string, data: string): void {
    this.sessions.get(workspaceId)?.proc.write(data);
    const s = this.sessions.get(workspaceId);
    if (s) this.markActive(s);
  }

  resize(workspaceId: string, cols: number, rows: number): void {
    try {
      this.sessions.get(workspaceId)?.proc.resize(Math.max(1, cols), Math.max(1, rows));
    } catch {
      /* ignore resize on dead pty */
    }
  }

  stop(workspaceId: string): void {
    const session = this.sessions.get(workspaceId);
    if (!session) return;
    try {
      session.proc.kill();
    } catch {
      /* already dead */
    }
    this.sessions.delete(workspaceId);
  }

  private markActive(session: PtySession): void {
    if (session.status !== "running") this.setStatus(session, "running");
    if (session.quietTimer) clearTimeout(session.quietTimer);
    session.quietTimer = setTimeout(() => {
      if (session.status === "running") this.setStatus(session, "waiting-for-input");
    }, QUIET_MS);
  }

  private setStatus(session: PtySession, status: RuntimeStatus): void {
    session.status = status;
    this.setStatusInDb(session.workspaceId, status);
  }

  private setStatusInDb(workspaceId: string, status: RuntimeStatus): void {
    db.update(workspaces).set({ runtimeStatus: status }).where(eq(workspaces.id, workspaceId)).run();
  }

  // Zapis logów do DB w paczkach (throttle), żeby replay działał też po restarcie.
  private queueLog(session: PtySession, data: string): void {
    session.pendingLog += data;
    if (session.flushTimer) return;
    session.flushTimer = setTimeout(() => this.flushLog(session), 500);
  }

  private flushLog(session: PtySession): void {
    if (session.flushTimer) {
      clearTimeout(session.flushTimer);
      session.flushTimer = undefined;
    }
    if (!session.pendingLog) return;
    db.insert(terminalLogs).values({ workspaceId: session.workspaceId, chunk: session.pendingLog }).run();
    session.pendingLog = "";
  }
}

export const agentRunner = new AgentRunner();
