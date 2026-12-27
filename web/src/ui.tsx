import { useEffect } from "react";
import type { Priority, RuntimeStatus } from "./types.ts";

// Shared look-up tables, small UI primitives and icons — used by the top bar, board, task
// panel, full-screen task view and Monitor so they can't drift apart.

export const STATUS_DOT: Record<string, string> = {
  idle: "bg-status-idle",
  running: "bg-status-running",
  "waiting-for-input": "bg-status-waiting",
  exited: "bg-status-exited",
};
export const STATUS_TEXT: Record<string, string> = {
  idle: "text-text-muted",
  running: "text-status-running",
  "waiting-for-input": "text-status-waiting",
  exited: "text-status-exited",
};
export const STATUS_LABEL: Record<string, string> = {
  idle: "idle",
  running: "running",
  "waiting-for-input": "waiting for input",
  exited: "exited",
};
export const statusDot = (s: RuntimeStatus | string) => STATUS_DOT[s] ?? "bg-status-idle";

export const PRIORITIES: { value: Priority; label: string; color: string }[] = [
  { value: "low", label: "Low", color: "bg-prio-low" },
  { value: "medium", label: "Medium", color: "bg-prio-medium" },
  { value: "high", label: "High", color: "bg-prio-high" },
  { value: "urgent", label: "Urgent", color: "bg-prio-urgent" },
];
export const prioMeta = (p: Priority) => PRIORITIES.find((x) => x.value === p) || PRIORITIES[1];

export const AGENT_LABELS: Record<string, string> = {
  claude: "Claude Code",
  cursor: "Cursor",
  codex: "Codex",
  gemini: "Gemini CLI",
  aider: "Aider",
  opencode: "OpenCode",
  copilot: "GitHub Copilot CLI",
};
export const agentLabel = (id: string) => AGENT_LABELS[id] || id;

export const copyText = (text: string) => navigator.clipboard?.writeText(text).catch(() => {});

// DB timestamps are unix seconds (`unixepoch()`).
export function formatDate(ts: number): string {
  return new Date(ts * 1000).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

// Esc closes the topmost thing — but not while typing in a field or a terminal.
export function useEscape(onEscape: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const el = e.target as HTMLElement | null;
      if (el && (el.closest(".xterm") || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      onEscape();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onEscape, enabled]);
}

export function PriorityChip({ priority }: { priority: Priority }) {
  const pm = prioMeta(priority);
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-bg-panel px-2 py-0.5 text-xs text-text-muted">
      <span className={`h-1.5 w-1.5 rounded-sm ${pm.color}`} />
      {pm.label}
    </span>
  );
}

export function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="font-mono text-xs">
      <span className="text-status-running">+{additions}</span> <span className="text-status-exited">−{deletions}</span>
    </span>
  );
}

/* ---------------- modals ---------------- */

export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-6" onClick={onClose}>
      <div className={`max-h-full w-full overflow-y-auto rounded-2xl border border-border bg-bg-elevated p-5 shadow-2xl ${wide ? "max-w-4xl" : "max-w-lg"}`} onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-base font-semibold tracking-tight">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, hint, required, children }: { label: string; hint?: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label className="mb-3 block">
      <span className="text-xs font-medium text-text-muted">
        {label}
        {required && <span className="ml-0.5 text-status-exited">*</span>}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-text-faint">{hint}</span>}
    </label>
  );
}

export function ModalActions({ onClose, onSubmit, disabled, label }: { onClose: () => void; onSubmit: () => void; disabled: boolean; label: string }) {
  return (
    <div className="mt-1 flex justify-end gap-2">
      <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover">
        Cancel
      </button>
      <button onClick={onSubmit} disabled={disabled} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50">
        {label}
      </button>
    </div>
  );
}

export function Btn({ kind = "ghost", ...p }: { kind?: "ghost" | "primary" | "danger" } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = {
    ghost: "border border-border text-text-muted hover:bg-bg-hover hover:text-text",
    primary: "bg-accent font-medium text-white hover:bg-accent-hover",
    danger: "border border-status-exited/40 text-status-exited hover:bg-status-exited/10",
  }[kind];
  return <button type="button" {...p} className={`rounded-lg px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${look} ${p.className ?? ""}`} />;
}

export function ErrorBanner({ children }: { children: React.ReactNode }) {
  return <div className="mb-3 whitespace-pre-wrap rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{children}</div>;
}

/* ---------------- icons ---------------- */

type IconProps = { size?: number; className?: string };
const svg = (size: number, className: string | undefined, children: React.ReactNode) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    {children}
  </svg>
);
export const ChevronDownIcon = ({ size = 14, className }: IconProps) => svg(size, className, <path d="m6 9 6 6 6-6" />);
export const CloseIcon = ({ size = 16, className }: IconProps) => svg(size, className, <path d="M6 6l12 12M18 6 6 18" />);
export const ExpandIcon = ({ size = 15, className }: IconProps) => svg(size, className, <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />);
export const SearchIcon = ({ size = 14, className }: IconProps) => svg(size, className, <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>);
export const PlusIcon = ({ size = 16, className }: IconProps) => svg(size, className, <path d="M12 5v14M5 12h14" />);
export const CheckIcon = ({ size = 15, className }: IconProps) => svg(size, className, <path d="M5 12l5 5 9-10" />);
export const BranchIcon = ({ size = 12, className }: IconProps) =>
  svg(size, className, <><line x1="6" y1="3" x2="6" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" /></>);
export const CopyIcon = ({ size = 11, className }: IconProps) =>
  svg(size, className, <><rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>);
export const CloneIcon = ({ size = 16, className }: IconProps) =>
  svg(size, className, <><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="8" r="2.5" /><path d="M6 8.5v7M18 10.5c0 4-6 3-10.5 6" /></>);
export const GearIcon = ({ size = 16, className }: IconProps) =>
  svg(
    size,
    className,
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </>,
  );
