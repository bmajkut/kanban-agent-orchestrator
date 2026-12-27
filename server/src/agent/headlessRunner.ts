import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CLAUDE_BIN, DATA_DIR } from "../config.ts";
import { lock, unlock } from "./sessionLocks.ts";

export interface RunOptions {
  runId: string;
  workspaceId?: string | null;
  cwd: string;
  prompt: string;
  schema: { required?: readonly string[] } & Record<string, unknown>;
  sessionId: string;
  resume: boolean;
  model?: string | null;
  permissions: "read" | "full";
  timeoutMs: number;
  onText: (text: string) => void;
  onEvent?: (event: any) => void;
  onStart?: (pid: number) => void;
}

export interface RunResult {
  ok: boolean;
  output?: any;
  error?: string;
  rateLimited?: boolean;
  resetsAt?: number; // ms
  sessionMissing?: boolean;
}

const running = new Map<string, { proc: ChildProcess; workspaceId?: string | null }>();

export function buildArgs(o: Pick<RunOptions, "schema" | "sessionId" | "resume" | "model" | "permissions">): string[] {
  const args = ["-p", "--output-format", "stream-json", "--verbose", "--json-schema", JSON.stringify(o.schema)];
  args.push(o.resume ? "--resume" : "--session-id", o.sessionId);
  if (o.model) args.push("--model", o.model);
  if (o.permissions === "full") args.push("--dangerously-skip-permissions");
  else args.push("--tools", "Read,Grep,Glob", "--permission-mode", "dontAsk", "--strict-mcp-config");
  return args;
}

// Environment without KAO's own settings: NODE_ENV=production would make npm skip dev dependencies,
// and PORT / AGENT_BOARD_DATA_DIR would point the project's commands at the running KAO.
const OWN = /^(axm_|pm_|PM2_|AGENT_BOARD_|NODE_CHANNEL_)/;
const PM2 = ["node_version", "version", "unstable_restarts", "restart_time", "created_at", "status", "unique_id", "vizion_running", "km_link", "exec_mode", "name", "cwd", "exec_interpreter", "node_args", "env", "kill_timeout", "merge_logs", "vizion", "autostart", "autorestart", "max_restarts", "instance_var", "pmx", "automation", "treekill", "username", "windowsHide", "kill_retry_time", "namespace", "prev_restart_delay", "script", "exit_code", "agent-board", "NODE_APP_INSTANCE"];
export function projectEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...base };
  const pm2 = "pm_id" in env;
  for (const k of Object.keys(env)) if (OWN.test(k) || (pm2 && PM2.includes(k)) || ["NODE_ENV", "PORT", "HOST"].includes(k)) delete env[k];
  return env;
}

// Agent działa na subskrypcji i bez poświadczeń GitHuba (ochrona przed przypadkiem, nie izolacja).
export function agentEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = projectEnv(base);
  for (const k of Object.keys(env)) {
    if (["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT"].includes(k)) delete env[k];
    else if (k.startsWith("CLAUDE_CODE_") && k !== "CLAUDE_CODE_OAUTH_TOKEN") delete env[k];
  }
  env.GH_CONFIG_DIR = join(DATA_DIR, "empty-gh");
  mkdirSync(env.GH_CONFIG_DIR, { recursive: true });
  return env;
}

const short = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n)}…` : s);

// Zamienia zdarzenie strumienia na czytelny wpis przebiegu.
export function renderEvent(ev: any): string {
  if (ev.type === "assistant") {
    return (ev.message?.content ?? [])
      .map((c: any) => {
        if (c.type === "text") return `${c.text}\n`;
        if (c.type === "tool_use" && c.name === "StructuredOutput") return `\x1b[35m[result]\x1b[0m\n${JSON.stringify(c.input, null, 2)}\n`;
        if (c.type === "tool_use") return `\x1b[36m[${c.name}]\x1b[0m ${short(c.input?.command ?? c.input?.file_path ?? c.input?.pattern ?? JSON.stringify(c.input))}\n`;
        return "";
      })
      .join("");
  }
  if (ev.type === "user" && Array.isArray(ev.message?.content)) {
    return ev.message.content
      .filter((c: any) => c.type === "tool_result")
      .map((c: any) => {
        const t = typeof c.content === "string" ? c.content : (c.content ?? []).map((x: any) => x.text ?? "").join("");
        return t ? `\x1b[2m${short(t)}\x1b[0m\n` : "";
      })
      .join("");
  }
  return "";
}

function killGroup(proc: ChildProcess) {
  const pid = proc.pid;
  if (!pid) return;
  const sig = (s: NodeJS.Signals) => {
    try {
      process.kill(-pid, s);
    } catch {
      /* grupa już nie istnieje */
    }
  };
  sig("SIGTERM");
  setTimeout(() => sig("SIGKILL"), 5000).unref();
}

export function killRun(runId: string): void {
  const r = running.get(runId);
  if (r) killGroup(r.proc);
}

export function killWorkspaceRun(workspaceId: string): void {
  for (const r of running.values()) if (r.workspaceId === workspaceId) killGroup(r.proc);
}

export function killAllNow(): void {
  for (const { proc } of running.values()) {
    try {
      if (proc.pid) process.kill(-proc.pid, "SIGKILL");
    } catch {
      /* noop */
    }
  }
}

// Po twardym restarcie: ubij osierocony proces, ale tylko gdy PID nadal należy do tej sesji.
export function killOrphan(pid: number | null, sessionId: string | null): void {
  if (!pid || !sessionId) return;
  try {
    if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(sessionId)) process.kill(-pid, "SIGKILL");
  } catch {
    /* proces nie istnieje */
  }
}

export function runHeadless(o: RunOptions): Promise<RunResult> {
  return new Promise((resolve) => {
    if (o.workspaceId) lock(o.workspaceId);
    const proc = spawn(CLAUDE_BIN, buildArgs(o), { cwd: o.cwd, env: agentEnv(), detached: true, stdio: ["pipe", "pipe", "pipe"] });
    running.set(o.runId, { proc, workspaceId: o.workspaceId });
    if (proc.pid) o.onStart?.(proc.pid);

    let buf = "";
    let stderr = "";
    let result: any = null;
    let rejectedReset: number | undefined;
    let limitRejected = false;
    let timedOut = false;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(proc);
    }, o.timeoutMs);

    const finish = (r: RunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      running.delete(o.runId);
      if (o.workspaceId) unlock(o.workspaceId);
      resolve(r);
    };

    const handleLine = (line: string) => {
      if (!line.trim()) return;
      let ev: any;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      if (ev.type === "result") result = ev;
      if (ev.type === "rate_limit_event") {
        limitRejected = ev.rate_limit_info?.status === "rejected";
        if (limitRejected && ev.rate_limit_info.resetsAt) rejectedReset = ev.rate_limit_info.resetsAt * 1000;
      }
      const text = renderEvent(ev);
      if (text) o.onText(text);
      o.onEvent?.(ev);
    };

    proc.stdout!.setEncoding("utf8");
    proc.stdout!.on("data", (d: string) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        handleLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    proc.stderr!.setEncoding("utf8");
    proc.stderr!.on("data", (d: string) => (stderr = (stderr + d).slice(-4000)));
    proc.stdin!.on("error", () => {});
    proc.stdin!.end(o.prompt);

    proc.on("error", (e) => finish({ ok: false, error: `could not start claude: ${e.message}` }));
    proc.on("close", (code) => {
      handleLine(buf);
      // Sprzątnij procesy pozostawione przez agenta (np. serwery dev uruchomione w tle).
      killGroup(proc);
      if (timedOut) return finish({ ok: false, error: `time limit exceeded (${Math.round(o.timeoutMs / 60000)} min)` });
      const out = result?.structured_output;
      const valid = out && typeof out === "object" && (o.schema.required ?? []).every((k) => k in out);
      if (code === 0 && result && !result.is_error && valid) return finish({ ok: true, output: out });
      const msg = String((result?.is_error && (result.result || (result.errors ?? []).join("; "))) || stderr.trim() || "");
      if (limitRejected || /(usage|session|weekly|5-hour) limit|hit your limit|limit reached/i.test(msg)) {
        return finish({ ok: false, rateLimited: true, resetsAt: rejectedReset, error: msg || "subscription limit reached" });
      }
      if (/No conversation found/i.test(msg)) return finish({ ok: false, sessionMissing: true, error: msg });
      if (code === 0 && result && !valid) return finish({ ok: false, error: "the agent did not return a result in the expected format" });
      finish({ ok: false, error: short(msg, 1000) || `claude exited with code ${code}` });
    });
  });
}
