import type { Workspace } from "./types.ts";

// What a workspace's agent is doing, as shown to the user.
export type DisplayStatus = "working" | "waiting" | "stopped" | "exited" | "archived";

export function displayStatus(w: Pick<Workspace, "status" | "live" | "runtimeStatus">): DisplayStatus {
  if (w.status === "archived") return "archived";
  if (!w.live) return w.runtimeStatus === "exited" ? "exited" : "stopped";
  return w.runtimeStatus === "running" ? "working" : "waiting";
}

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  working: "Working",
  waiting: "Waiting for you",
  stopped: "Not running",
  exited: "Agent exited",
  archived: "Archived",
};

export const STATUS_DOT: Record<DisplayStatus, string> = {
  working: "bg-status-running",
  waiting: "bg-status-waiting",
  stopped: "bg-status-idle",
  exited: "bg-status-exited",
  archived: "bg-status-idle/50",
};

export const AGENT_LABELS: Record<string, string> = {
  claude: "Claude Code",
  cursor: "Cursor",
  codex: "Codex",
  gemini: "Gemini CLI",
  aider: "Aider",
  opencode: "OpenCode",
  copilot: "GitHub Copilot CLI",
};

// "now", "5m", "3h", "2d" since a unix timestamp (seconds).
export function ago(unixSec: number | null | undefined): string {
  if (!unixSec) return "";
  const s = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function agoText(unixSec: number | null | undefined): string {
  const a = ago(unixSec);
  return a === "now" ? "just now" : a ? `${a} ago` : "";
}

// Case- and diacritics-insensitive "every word appears somewhere" match.
export function fuzzyMatch(query: string, ...fields: (string | null | undefined)[]): boolean {
  const norm = (s: string) =>
    s
      .replace(/[łŁ]/g, "l")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const hay = norm(fields.filter(Boolean).join(" "));
  return norm(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}
