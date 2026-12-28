import { projectEnv } from "./headlessRunner.ts";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { workspaces, terminalLogs, tasks } from "../db/schema.ts";
import { YOLO } from "../config.ts";
import { isLocked } from "./sessionLocks.ts";
import { resolveAgentType } from "./agentTypes.ts";
import { resolveCommand } from "./resolveCommand.ts";

// Delay before typing the seed prompt into agents that don't accept it as a CLI argument —
// long enough for the CLI to finish its startup banner and be ready for input.
const SEED_PROMPT_DELAY_MS = 1500;

const require = createRequire(import.meta.url);
// node-pty is CJS — loaded via require for reliable interop.
const pty = require("node-pty") as typeof import("node-pty");

export type RuntimeStatus = "idle" | "running" | "waiting-for-input" | "exited";

type Client = {
  send: (data: string) => void;
};

const MAX_BUFFER = 256 * 1024; // replay buffer cap per workspace
const QUIET_MS = 3000; // no output => waiting-for-input (heuristic)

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

  // Current PTY size — lets view-only terminals (Monitor tiles) render at the session's real
  // geometry instead of resizing it to their own small box.
  getSize(workspaceId: string): { cols: number; rows: number } | null {
    const proc = this.sessions.get(workspaceId)?.proc;
    return proc ? { cols: proc.cols, rows: proc.rows } : null;
  }

  getStatus(workspaceId: string): RuntimeStatus | null {
    return this.sessions.get(workspaceId)?.status ?? null;
  }

  // Starts a new session or resumes an existing one, using whichever CLI the workspace's
  // agentType maps to (see agentTypes.ts).
  async startOrResume(workspaceId: string): Promise<void> {
    if (this.sessions.has(workspaceId)) return;

    const ws = db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
    if (!ws) throw new Error("workspace not found");
    if (isLocked(workspaceId)) throw new Error("an agent action is running in this workspace");
    if (ws.agentId && !ws.takenOver) throw new Error("this is an agent workspace — use \"Take over\"");
    if (!ws.worktreePath) throw new Error("workspace has no worktree on disk (archived?)");

    const agent = resolveAgentType(ws.agentType);
    let sessionId = ws.agentSessionId;
    const args: string[] = [];
    // YOLO: no confirmations (auto-trust the directory + every tool).
    if (YOLO) args.push(...agent.yoloArgs);

    let seedPrompt: string | undefined;
    if (agent.supportsResume && sessionId) {
      // Resuming an existing session — don't re-seed it with a prompt.
      args.push(...(agent.resumeArgs?.(sessionId) ?? []));
    } else {
      if (agent.supportsResume) {
        sessionId = randomUUID();
        args.push(...(agent.sessionIdArgs?.(sessionId) ?? []));
        db.update(workspaces).set({ agentSessionId: sessionId }).where(eq(workspaces.id, workspaceId)).run();
      }
      // First prompt of a new session = the task description.
      const task = db.select().from(tasks).where(eq(tasks.id, ws.taskId)).get();
      const desc = task?.description?.trim();
      if (desc) {
        if (agent.seedPromptViaArg) args.push(desc);
        else seedPrompt = desc;
      }
    }

    // Resolve to a full executable path — node-pty can't launch a bare Windows shim name
    // (`.cmd`/`.bat`), it fails with "File not found:". See resolveCommand.
    const command = resolveCommand(agent.command);
    if (!command) {
      throw new Error(
        `agent CLI '${agent.command}' was not found on PATH — install it or make sure it is on the server's PATH`,
      );
    }

    let proc: import("node-pty").IPty;
    try {
      proc = pty.spawn(command, args, {
        name: "xterm-256color",
        cols: 80,
        rows: 24,
        cwd: ws.worktreePath,
        env: { ...projectEnv(), TERM: "xterm-256color" } as { [k: string]: string },
      });
    } catch (e: any) {
      throw new Error(`failed to start '${agent.command}' (${command}): ${e?.message || e}`);
    }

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

    // Agents that don't accept the first prompt as a CLI argument get it typed into the PTY
    // instead, once the CLI has had a moment to start up.
    if (seedPrompt) {
      const prompt = seedPrompt;
      setTimeout(() => {
        if (this.sessions.get(workspaceId) === session) session.proc.write(`${prompt}\r`);
      }, SEED_PROMPT_DELAY_MS);
    }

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
      for (const c of session.clients) c.send("\r\n\x1b[2m[session ended]\x1b[0m\r\n");
      this.sessions.delete(workspaceId);
    });
  }

  attach(workspaceId: string, client: Client): void {
    const session = this.sessions.get(workspaceId);
    if (!session) return;
    // Replay the buffer — so reconnecting/refreshing doesn't show a blank screen.
    if (session.buffer) client.send(session.buffer);
    session.clients.add(client);
  }

  // Replay from the DB when the session isn't in memory (e.g. after a server restart, exited).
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
    // Flush synchronously and cancel the pending timers now, before the caller potentially
    // deletes the workspace row — otherwise the throttled flush timer fires later and its
    // terminal_logs insert violates the workspace_id foreign key, crashing the process.
    if (session.quietTimer) clearTimeout(session.quietTimer);
    this.flushLog(session);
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

  // Batch log writes to the DB (throttled), so replay still works after a restart.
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
