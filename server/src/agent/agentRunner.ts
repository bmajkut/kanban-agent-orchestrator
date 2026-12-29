import { projectEnv } from "./headlessRunner.ts";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { exec, execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { eq } from "drizzle-orm";
import { db, sqlite } from "../db/index.ts";
import { workspaces, terminalLogs, tasks } from "../db/schema.ts";
import { pruneWorkspaceLogs } from "../db/maintenance.ts";
import { IDLE_STOP_MS, YOLO } from "../config.ts";
import { emitBoardEvent } from "../events.ts";
import { isLocked } from "./sessionLocks.ts";
import { resolveAgentType, type AgentTypeDef } from "./agentTypes.ts";
import { resolveCommand } from "./resolveCommand.ts";

const require = createRequire(import.meta.url);
// node-pty is CJS — loaded via require for reliable interop.
const pty = require("node-pty") as typeof import("node-pty");

export type RuntimeStatus = "idle" | "running" | "waiting-for-input" | "exited";

// What a terminal shows next to the output: whether an agent is attached, and what starting
// it again would do.
export interface SessionState {
  live: boolean;
  starting: boolean;
  runtimeStatus: RuntimeStatus;
  runtimeStatusAt: number | null;
  tokens: string | null;
  // The workspace had an agent session before.
  hasRun: boolean;
  // Starting again continues that conversation (otherwise a new one starts).
  canResume: boolean;
  // Why the last session ended (stopped / exited / idle / restarted / server-shutdown).
  reason: string | null;
  // Why the last start failed.
  error: string | null;
}

export interface TerminalClient {
  sendData: (data: string) => void;
  sendState: (state: SessionState) => void;
}

const MAX_BUFFER = 256 * 1024; // replay buffer cap per workspace
const QUIET_MS = 3000; // no output => waiting-for-input (heuristic)
// Agents go briefly silent mid-task (model latency, a quiet command), so a notification waits
// for this much more silence on top of QUIET_MS ...
const NOTIFY_CONFIRM_MS = 4000;
// ... and needs at least this much agent work since the user's last Enter (or the previous
// notification) — a quick reply the user is watching anyway isn't worth one.
const NOTIFY_MIN_WORK_MS = 5000;
// Output arriving this long after the last keystroke is the agent's own work, not an echo.
const AGENT_OUTPUT_GAP_MS = 1500;
const PRUNE_EVERY_BYTES = 256 * 1024;
const TOKENS_EMIT_MS = 5000;
// cmd.exe (which runs the .cmd/.bat shims agent CLIs install on Windows) rejects command lines
// over 8191 characters — longer first prompts are typed into the PTY instead.
const WIN_SHIM_CMDLINE_LIMIT = 7500;
// A typed first prompt is sent once the CLI has been quiet this long (startup finished) ...
const SEED_QUIET_MS = 1500;
// ... or after this long regardless.
const SEED_MAX_WAIT_MS = 20_000;
const CREATE_SESSION_TIMEOUT_MS = 30_000;
const IDLE_CHECK_MS = 10 * 60 * 1000;

const ANSI_RE = /\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[@-_]/g;
// Cursor's status line ("Thinking 85.01k tokens").
const TOKENS_RE = /(\d+(?:[.,]\d+)?[kKmM]?)\s+tokens\b/g;

interface PtySession {
  workspaceId: string;
  proc: import("node-pty").IPty;
  buffer: string;
  status: RuntimeStatus;
  statusAt: number;
  quietTimer?: NodeJS.Timeout;
  notifyTimer?: NodeJS.Timeout;
  pendingLog: string;
  flushTimer?: NodeJS.Timeout;
  loggedSincePrune: number;
  // ms timestamps for the waiting heuristic, notifications and the idle stop
  startedAt: number;
  turnStartedAt: number;
  lastNotifyAt: number;
  lastInputAt: number;
  lastOutputAt: number;
  tokens: string | null;
  tokensSentAt: number;
  bracketedPaste: boolean;
  stopped: boolean;
}

const nowSec = () => Math.floor(Date.now() / 1000);
const isWinShim = (command: string) => process.platform === "win32" && /\.(cmd|bat)$/i.test(command);

class AgentRunner {
  private sessions = new Map<string, PtySession>();
  // Terminals watching a workspace — kept independently of sessions, so a terminal opened on a
  // stopped workspace starts streaming as soon as an agent is started for it.
  private clients = new Map<string, Set<TerminalClient>>();
  private starting = new Map<string, Promise<void>>();
  private endReasons = new Map<string, string>();
  private startErrors = new Map<string, string>();
  private sizes = new Map<string, { cols: number; rows: number }>();

  constructor() {
    if (IDLE_STOP_MS > 0) setInterval(() => this.stopIdleSessions(), IDLE_CHECK_MS).unref();
  }

  isAlive(workspaceId: string): boolean {
    return this.sessions.has(workspaceId);
  }

  tokens(workspaceId: string): string | null {
    return this.sessions.get(workspaceId)?.tokens ?? null;
  }

  // Current PTY size — lets view-only terminals (Monitor tiles) render at the session's real
  // geometry instead of resizing it to their own small box.
  getSize(workspaceId: string): { cols: number; rows: number } | null {
    const proc = this.sessions.get(workspaceId)?.proc;
    return proc ? { cols: proc.cols, rows: proc.rows } : null;
  }

  state(workspaceId: string): SessionState {
    const ws = db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
    const session = this.sessions.get(workspaceId);
    const hasRun = !!ws && (!!ws.agentSessionId || this.hasLogs(workspaceId));
    return {
      live: !!session,
      starting: this.starting.has(workspaceId),
      runtimeStatus: (session?.status ?? ws?.runtimeStatus ?? "idle") as RuntimeStatus,
      runtimeStatusAt: session ? session.statusAt : ws?.runtimeStatusAt ?? null,
      tokens: session?.tokens ?? null,
      hasRun,
      canResume: !!ws && hasRun && resumeMode(resolveAgentType(ws.agentType), ws.agentSessionId) !== null,
      reason: session ? null : this.endReasons.get(workspaceId) ?? null,
      error: this.startErrors.get(workspaceId) ?? null,
    };
  }

  // Starts the workspace's agent. By default it continues the previous conversation when the
  // agent supports that, otherwise it starts a new one — the task description is only sent as
  // the first prompt of a workspace's very first conversation. `fresh` always starts a new
  // conversation seeded with the task description.
  start(workspaceId: string, opts: { fresh?: boolean } = {}): Promise<void> {
    if (this.sessions.has(workspaceId)) return Promise.resolve();
    const pending = this.starting.get(workspaceId);
    if (pending) return pending;
    // spawnSession runs in a microtask, after this start is registered as pending.
    const p = Promise.resolve()
      .then(() => this.spawnSession(workspaceId, !!opts.fresh))
      .then(() => {
        this.startErrors.delete(workspaceId);
      })
      .catch((e: any) => {
        this.startErrors.set(workspaceId, e?.message || String(e));
        throw e;
      })
      .finally(() => {
        this.starting.delete(workspaceId);
        this.broadcastState(workspaceId);
      });
    this.starting.set(workspaceId, p);
    this.broadcastState(workspaceId);
    return p;
  }

  async restart(workspaceId: string): Promise<void> {
    this.stop(workspaceId, "restarted");
    await this.start(workspaceId);
  }

  // Kills the agent's whole process tree — on Windows killing just the PTY can leave the real
  // CLI process running (holding locks on its conversation files). Synchronous, so it also
  // works from shutdown handlers.
  stop(workspaceId: string, reason = "stopped"): void {
    const session = this.sessions.get(workspaceId);
    if (!session) return;
    session.stopped = true;
    clearTimeout(session.quietTimer);
    clearTimeout(session.notifyTimer);
    // Flush synchronously and cancel the pending timers now, before the caller potentially
    // deletes the workspace row — otherwise the throttled flush timer fires later and its
    // terminal_logs insert violates the workspace_id foreign key.
    this.flushLog(session);
    killTree(session.proc);
    this.sessions.delete(workspaceId);
    this.endReasons.set(workspaceId, reason);
    const at = this.setStatusInDb(workspaceId, "idle");
    const note =
      reason === "idle"
        ? `[agent stopped after ${Math.round(IDLE_STOP_MS / 3600000)} h without activity]`
        : reason === "server-shutdown"
          ? "[agent stopped — server shutting down]"
          : "[agent stopped]";
    this.broadcastData(workspaceId, `\r\n\x1b[2m${note}\x1b[0m\r\n`);
    this.broadcastState(workspaceId);
    this.emitStatus(workspaceId, false, "idle", at);
  }

  stopAll(reason = "server-shutdown"): void {
    for (const id of [...this.sessions.keys()]) {
      try {
        this.stop(id, reason);
      } catch {
        /* keep stopping the rest */
      }
    }
  }

  attach(workspaceId: string, client: TerminalClient): void {
    let set = this.clients.get(workspaceId);
    if (!set) this.clients.set(workspaceId, (set = new Set()));
    set.add(client);
    // Replay — so reconnecting/refreshing doesn't show a blank screen.
    const session = this.sessions.get(workspaceId);
    const replay = session ? session.buffer : this.replayTail(workspaceId);
    if (replay) client.sendData(replay);
    client.sendState(this.state(workspaceId));
  }

  detach(workspaceId: string, client: TerminalClient): void {
    const set = this.clients.get(workspaceId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) this.clients.delete(workspaceId);
  }

  write(workspaceId: string, data: string): void {
    const s = this.sessions.get(workspaceId);
    if (!s) return;
    s.proc.write(data);
    s.lastInputAt = Date.now();
    if (data.includes("\r")) s.turnStartedAt = s.lastInputAt;
    this.markActive(s);
  }

  resize(workspaceId: string, cols: number, rows: number): void {
    const size = { cols: Math.max(1, cols | 0), rows: Math.max(1, rows | 0) };
    this.sizes.set(workspaceId, size);
    try {
      this.sessions.get(workspaceId)?.proc.resize(size.cols, size.rows);
    } catch {
      /* ignore resize on dead pty */
    }
  }

  // A hard kill of the previous server process (crash, pm2 kill_timeout) can leave agent
  // process trees behind, still holding their conversation files. Kill the ones that are
  // provably ours: the command line carries one of our recorded conversation ids and the
  // parent process (the old server) is gone.
  async reapOrphans(): Promise<void> {
    if (process.platform !== "win32") return;
    const ids = db
      .select({ id: workspaces.agentSessionId })
      .from(workspaces)
      .all()
      .map((r) => r.id)
      .filter((id): id is string => !!id && id.length >= 32);
    if (!ids.length) return;
    const orphans = await listParentlessProcesses(["--resume", "--session-id"]);
    for (const p of orphans) {
      if (!ids.some((id) => p.commandLine.includes(id))) continue;
      try {
        execFileSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 10_000 });
        console.log(`  agent-board: killed orphaned agent process tree (pid ${p.pid})`);
      } catch {
        /* already gone */
      }
    }
  }

  private async spawnSession(workspaceId: string, fresh: boolean): Promise<void> {
    const ws = db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
    if (!ws) throw new Error("workspace not found");
    if (isLocked(workspaceId)) throw new Error("an agent action is running in this workspace");
    if (ws.agentId && !ws.takenOver) throw new Error("this is an agent workspace — use \"Take over\"");
    if (ws.status !== "active") throw new Error("workspace is archived — resume it first");
    if (!ws.worktreePath) throw new Error("workspace has no folder on disk");
    if (ws.kind === "scratch") mkdirSync(ws.worktreePath, { recursive: true });
    else if (!existsSync(ws.worktreePath)) throw new Error(`workspace folder is missing: ${ws.worktreePath}`);

    const agent = resolveAgentType(ws.agentType);
    // Resolve to a full executable path — node-pty can't launch a bare Windows shim name
    // (`.cmd`/`.bat`), it fails with "File not found:". See resolveCommand.
    const command = resolveCommand(agent.command);
    if (!command) {
      throw new Error(
        `agent CLI '${agent.command}' was not found on PATH — install it or make sure it is on the server's PATH`,
      );
    }

    const hasRun = !!ws.agentSessionId || this.hasLogs(workspaceId);
    const args: string[] = [];
    // YOLO: no confirmations (auto-trust the directory + every tool).
    if (YOLO) args.push(...agent.yoloArgs);

    const notices: string[] = [];
    let seed: string | undefined;
    const mode = !fresh && hasRun ? resumeMode(agent, ws.agentSessionId) : null;
    if (mode === "resume") {
      args.push(...agent.resumeArgs!(ws.agentSessionId!));
    } else if (mode === "continue") {
      // Ran before its conversation id was recorded — the folder's latest conversation.
      args.push(...agent.continueArgs!);
    } else {
      let sessionId: string | null = null;
      if (agent.supportsResume && agent.sessionIdArgs) {
        sessionId = randomUUID();
        args.push(...agent.sessionIdArgs(sessionId));
      } else if (agent.supportsResume && agent.createSessionArgs && agent.resumeArgs) {
        try {
          sessionId = await createSessionId(command, agent.createSessionArgs, ws.worktreePath);
          args.push(...agent.resumeArgs(sessionId));
        } catch (e: any) {
          notices.push(`couldn't create a resumable conversation (${e?.message || e}) — this one won't be resumable`);
        }
      }
      db.update(workspaces).set({ agentSessionId: sessionId }).where(eq(workspaces.id, workspaceId)).run();
      // First prompt = the task description — only for a workspace's first conversation (or an
      // explicit fresh start), never again on a plain restart.
      if (fresh || !hasRun) {
        const task = db.select().from(tasks).where(eq(tasks.id, ws.taskId)).get();
        seed = task?.description?.trim() || undefined;
      }
    }

    let typedSeed: string | undefined;
    if (seed) {
      const tooLong = isWinShim(command) && cmdLineLength([command, ...args, seed]) > WIN_SHIM_CMDLINE_LIMIT;
      if (agent.seedPromptViaArg && !tooLong) args.push(seed);
      else typedSeed = seed;
    }

    if (this.sessions.has(workspaceId)) return;
    const size = this.sizes.get(workspaceId) ?? { cols: 120, rows: 32 };
    let proc: import("node-pty").IPty;
    try {
      proc = pty.spawn(command, args, {
        name: "xterm-256color",
        cols: size.cols,
        rows: size.rows,
        cwd: ws.worktreePath,
        env: { ...projectEnv(), TERM: "xterm-256color" } as { [k: string]: string },
      });
    } catch (e: any) {
      throw new Error(`failed to start '${agent.command}' (${command}): ${e?.message || e}`);
    }

    const now = Date.now();
    const session: PtySession = {
      workspaceId,
      proc,
      buffer: "",
      status: "running",
      statusAt: nowSec(),
      pendingLog: "",
      loggedSincePrune: 0,
      startedAt: now,
      turnStartedAt: now,
      lastNotifyAt: 0,
      lastInputAt: 0,
      lastOutputAt: 0,
      tokens: null,
      tokensSentAt: 0,
      bracketedPaste: false,
      stopped: false,
    };
    this.sessions.set(workspaceId, session);
    this.endReasons.delete(workspaceId);
    this.startErrors.delete(workspaceId);
    this.setStatus(session, "running");
    // Watching terminals switch to the live stream before the first byte of it arrives.
    this.broadcastState(workspaceId);
    for (const n of notices) this.output(session, `\x1b[33m[agent-board] ${n}\x1b[0m\r\n`);

    proc.onData((data) => this.onOutput(session, data));
    proc.onExit(() => this.onExit(session));
    if (typedSeed) this.typeWhenReady(session, typedSeed);
  }

  private onOutput(session: PtySession, data: string): void {
    if (session.stopped) return;
    const on = data.lastIndexOf("\x1b[?2004h");
    const off = data.lastIndexOf("\x1b[?2004l");
    if (on !== off) session.bracketedPaste = on > off;
    session.lastOutputAt = Date.now();
    this.output(session, data);
    this.markActive(session);
    this.trackTokens(session, data);
  }

  private output(session: PtySession, data: string): void {
    session.buffer = (session.buffer + data).slice(-MAX_BUFFER);
    this.broadcastData(session.workspaceId, data);
    this.queueLog(session, data);
  }

  private onExit(session: PtySession): void {
    if (session.stopped) return; // stop() already cleaned up
    session.stopped = true;
    clearTimeout(session.quietTimer);
    clearTimeout(session.notifyTimer);
    this.flushLog(session);
    const id = session.workspaceId;
    if (this.sessions.get(id) === session) this.sessions.delete(id);
    this.endReasons.set(id, "exited");
    const at = this.setStatusInDb(id, "exited");
    this.broadcastData(id, "\r\n\x1b[2m[session ended]\x1b[0m\r\n");
    this.broadcastState(id);
    this.emitStatus(id, false, "exited", at);
  }

  // Types a prompt into the agent once its startup output has settled. Uses bracketed paste
  // when the CLI enabled it, so a multi-line prompt arrives as one message.
  private typeWhenReady(session: PtySession, text: string): void {
    const startedAt = Date.now();
    const tick = () => {
      if (session.stopped) return;
      const settled = session.lastOutputAt > 0 && Date.now() - session.lastOutputAt >= SEED_QUIET_MS;
      if (!settled && Date.now() - startedAt < SEED_MAX_WAIT_MS) {
        setTimeout(tick, 250);
        return;
      }
      const body = session.bracketedPaste ? `\x1b[200~${text}\x1b[201~` : text.replace(/\r?\n/g, " ");
      session.proc.write(body);
      setTimeout(() => {
        if (!session.stopped) session.proc.write("\r");
      }, 200);
      session.lastInputAt = session.turnStartedAt = Date.now();
      this.markActive(session);
    };
    setTimeout(tick, 500);
  }

  private markActive(session: PtySession): void {
    if (session.stopped) return;
    if (session.status !== "running") this.setStatus(session, "running");
    clearTimeout(session.quietTimer);
    clearTimeout(session.notifyTimer);
    session.quietTimer = setTimeout(() => {
      if (session.stopped || session.status !== "running") return;
      this.setStatus(session, "waiting-for-input");
      session.notifyTimer = setTimeout(() => this.maybeNotify(session), NOTIFY_CONFIRM_MS);
    }, QUIET_MS);
  }

  // The agent has been silent for a while after doing real work on its own (not echoing the
  // user's typing) — worth telling the user it's their turn.
  private maybeNotify(session: PtySession): void {
    if (session.stopped || session.status !== "waiting-for-input") return;
    const agentDriven = session.lastOutputAt - session.lastInputAt > AGENT_OUTPUT_GAP_MS;
    const since = Math.max(session.turnStartedAt, session.lastNotifyAt);
    if (!agentDriven || session.lastOutputAt - since < NOTIFY_MIN_WORK_MS) return;
    session.lastNotifyAt = Date.now();
    this.emitStatus(session.workspaceId, true, session.status, session.statusAt, true);
  }

  private trackTokens(session: PtySession, data: string): void {
    if (!data.includes("tokens")) return;
    const text = data.replace(ANSI_RE, "");
    let last: string | null = null;
    for (const m of text.matchAll(TOKENS_RE)) last = m[1];
    if (!last || last === session.tokens) return;
    session.tokens = last;
    const now = Date.now();
    if (now - session.tokensSentAt < TOKENS_EMIT_MS) return;
    session.tokensSentAt = now;
    this.emitStatus(session.workspaceId, true, session.status, session.statusAt);
  }

  private setStatus(session: PtySession, status: RuntimeStatus): void {
    session.status = status;
    session.statusAt = this.setStatusInDb(session.workspaceId, status);
    this.emitStatus(session.workspaceId, true, status, session.statusAt);
  }

  private setStatusInDb(workspaceId: string, status: RuntimeStatus): number {
    const at = nowSec();
    db.update(workspaces).set({ runtimeStatus: status, runtimeStatusAt: at }).where(eq(workspaces.id, workspaceId)).run();
    return at;
  }

  private emitStatus(workspaceId: string, live: boolean, status: RuntimeStatus, at: number, notify = false): void {
    emitBoardEvent({
      type: "status",
      workspaceId,
      live,
      runtimeStatus: status,
      runtimeStatusAt: at,
      tokens: this.sessions.get(workspaceId)?.tokens ?? null,
      notify: notify || undefined,
    });
  }

  private broadcastData(workspaceId: string, data: string): void {
    const set = this.clients.get(workspaceId);
    if (set) for (const c of set) c.sendData(data);
  }

  private broadcastState(workspaceId: string): void {
    const set = this.clients.get(workspaceId);
    if (!set?.size) return;
    const state = this.state(workspaceId);
    for (const c of set) c.sendState(state);
  }

  private hasLogs(workspaceId: string): boolean {
    return !!sqlite.prepare("SELECT 1 FROM terminal_logs WHERE workspace_id = ? LIMIT 1").get(workspaceId);
  }

  // Replay from the DB when no session is in memory (e.g. after a server restart, exited):
  // only the newest rows, up to the replay cap.
  replayTail(workspaceId: string): string {
    const rows = sqlite
      .prepare("SELECT chunk FROM terminal_logs WHERE workspace_id = ? ORDER BY id DESC")
      .iterate(workspaceId) as IterableIterator<{ chunk: string }>;
    const parts: string[] = [];
    let size = 0;
    for (const r of rows) {
      parts.push(r.chunk);
      size += r.chunk.length;
      if (size >= MAX_BUFFER) break;
    }
    return parts.reverse().join("").slice(-MAX_BUFFER);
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
    const chunk = session.pendingLog;
    session.pendingLog = "";
    try {
      db.insert(terminalLogs).values({ workspaceId: session.workspaceId, chunk }).run();
      session.loggedSincePrune += chunk.length;
      if (session.loggedSincePrune >= PRUNE_EVERY_BYTES) {
        session.loggedSincePrune = 0;
        pruneWorkspaceLogs(session.workspaceId);
      }
    } catch {
      /* workspace row deleted meanwhile — nothing to keep */
    }
  }

  private stopIdleSessions(): void {
    const now = Date.now();
    for (const [id, s] of this.sessions) {
      if (now - Math.max(s.startedAt, s.lastInputAt, s.lastOutputAt) < IDLE_STOP_MS) continue;
      const ws = db.select().from(workspaces).where(eq(workspaces.id, id)).get();
      // Only agents whose conversation can be picked up again — stopping the others loses it.
      if (!ws || resumeMode(resolveAgentType(ws.agentType), ws.agentSessionId) === null) continue;
      this.stop(id, "idle");
    }
  }
}

// How a stopped conversation can be continued, if at all.
function resumeMode(agent: AgentTypeDef, sessionId: string | null): "resume" | "continue" | null {
  if (!agent.supportsResume) return null;
  if (sessionId && agent.resumeArgs) return "resume";
  if (agent.continueArgs) return "continue";
  return null;
}

function cmdLineLength(parts: string[]): number {
  return parts.reduce((n, p) => n + p.length + 3, 0);
}

// Runs the agent's "new conversation" command and returns the id it prints.
function createSessionId(command: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const done = (err: any, stdout: string | Buffer, stderr: string | Buffer) => {
      const id = String(stdout).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
      if (id) return resolve(id);
      const msg = String(stderr).trim() || err?.message || "no conversation id in its output";
      reject(new Error(msg.split(/\r?\n/)[0]));
    };
    const opts = { cwd, timeout: CREATE_SESSION_TIMEOUT_MS, windowsHide: true, env: process.env };
    // Node can only run a .cmd/.bat through a shell; the args are fixed strings from the registry.
    if (isWinShim(command)) exec(`"${command}" ${args.join(" ")}`, opts, done);
    else execFile(command, args, opts, done);
  });
}

function killTree(proc: import("node-pty").IPty): void {
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 10_000 });
    } catch {
      /* already gone */
    }
  } else {
    try {
      // The PTY child leads its own process group.
      process.kill(-proc.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
  try {
    proc.kill();
  } catch {
    /* already dead */
  }
}

// Windows processes whose command line contains one of `needles` and whose parent no longer
// exists.
function listParentlessProcesses(needles: string[]): Promise<{ pid: number; commandLine: string }[]> {
  const pattern = needles.map((n) => n.replace(/[^\w-]/g, "")).join("|");
  const script = [
    "$all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CommandLine",
    "$pids = @{}; foreach ($p in $all) { $pids[[int]$p.ProcessId] = $true }",
    `@($all | Where-Object { $_.CommandLine -and $_.CommandLine -match '${pattern}' -and -not $pids.ContainsKey([int]$_.ParentProcessId) } | Select-Object ProcessId, CommandLine) | ConvertTo-Json -Compress`,
  ].join("; ");
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve([]);
        try {
          const parsed = JSON.parse(String(stdout).trim() || "[]");
          const list = Array.isArray(parsed) ? parsed : [parsed];
          resolve(list.map((p: any) => ({ pid: Number(p.ProcessId), commandLine: String(p.CommandLine || "") })));
        } catch {
          resolve([]);
        }
      },
    );
  });
}

export const agentRunner = new AgentRunner();
