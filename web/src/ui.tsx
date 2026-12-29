import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "./api.ts";
import { STATUS_DOT as DISPLAY_DOT, type DisplayStatus } from "./status.ts";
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

/* ---------------- tooltips ---------------- */

// Explains the wrapped element on hover or keyboard focus. Drawn on top of everything, so dialogs don't clip it.
export function Tooltip({ text, children, className = "inline-flex", help = false }: { text: string; children: React.ReactNode; className?: string; help?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<React.CSSProperties | null>(null);
  const show = () => {
    const r = ref.current!.getBoundingClientRect();
    const width = Math.min(288, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - 8));
    const below = r.bottom + 170 < window.innerHeight || r.top < 170;
    setAt({ left, maxWidth: width, ...(below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 }) });
  };
  const hide = () => setAt(null);
  useEffect(() => {
    if (!at) return;
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [at]);
  return (
    <span
      ref={ref}
      className={className}
      onPointerEnter={(e) => e.pointerType === "mouse" && show()}
      onPointerLeave={(e) => e.pointerType === "mouse" && hide()}
      onFocus={(e) => (help || e.target.matches(":focus-visible")) && show()}
      onBlur={hide}
      onClick={(e) => {
        if (!help) return hide();
        e.preventDefault(); // inside a label the click would jump to the field
        e.stopPropagation();
        show();
      }}
      {...(help ? { tabIndex: 0, role: "note", "aria-label": text } : {})}
    >
      {children}
      {at &&
        createPortal(
          <span role="tooltip" style={at} className="pointer-events-none fixed z-[80] w-max whitespace-pre-line rounded-lg border border-border-strong bg-bg-panel px-3 py-2 text-xs font-normal leading-relaxed text-text shadow-2xl">
            {text}
          </span>,
          document.body,
        )}
    </span>
  );
}

// The "?" next to a setting.
export const Help = ({ text }: { text: string }) => (
  <Tooltip help text={text} className="inline-flex h-4 w-4 flex-shrink-0 cursor-help items-center justify-center rounded-full border border-border-strong text-[10px] font-semibold leading-none text-text-muted outline-none hover:border-accent hover:text-text focus-visible:border-accent">
    ?
  </Tooltip>
);

/* ---------------- modals ---------------- */

const SIZE = {
  sm: "max-w-md",
  md: "max-w-lg",
  wide: "max-w-2xl",
  // Content that loads, filters or switches tabs: a fixed height, so the window never jumps.
  lg: "h-[48rem] max-w-3xl",
  xl: "h-[46rem] max-w-5xl",
};
const openModals: symbol[] = [];

// The header (with X) and footer stay in place, only the content scrolls. Esc closes the topmost dialog;
// in a field it first leaves the field, so a stray Esc doesn't lose what was typed. Ctrl/Cmd+Enter
// runs `onSubmit`.
export function Modal({
  title,
  onClose,
  onSubmit,
  children,
  footer,
  tabs,
  size = "md",
}: {
  title: string;
  onClose: () => void;
  onSubmit?: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  tabs?: React.ReactNode;
  size?: keyof typeof SIZE;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  const submit = useRef(onSubmit);
  submit.current = onSubmit;
  useEffect(() => {
    const me = Symbol();
    openModals.push(me);
    const before = document.activeElement as HTMLElement | null;
    if (!panel.current!.contains(before)) panel.current!.focus();
    const onKey = (e: KeyboardEvent) => {
      if (openModals.at(-1) !== me) return;
      const el = e.target as HTMLElement;
      if (e.key === "Escape") {
        if (el.closest?.(".xterm")) return;
        e.stopImmediatePropagation();
        if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) && (el as HTMLInputElement).type !== "checkbox") panel.current!.focus();
        else close.current();
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && submit.current) {
        if (el.closest?.(".xterm")) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        submit.current();
      } else if (e.key === "Tab") {
        const all = [...panel.current!.querySelectorAll<HTMLElement>("a[href],button,input,select,textarea,summary,[tabindex='0']")].filter((x) => !(x as HTMLButtonElement).disabled && x.offsetParent);
        const [first, last] = [all[0], all.at(-1)];
        const outside = !panel.current!.contains(el) || el === panel.current;
        if (e.shiftKey ? el === first || outside : el === last || !panel.current!.contains(el)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      openModals.splice(openModals.indexOf(me), 1);
      if (before?.isConnected) before.focus();
    };
  }, []);
  const fixed = size === "lg" || size === "xl";
  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex justify-center bg-black/60 p-2 backdrop-blur-sm sm:p-6 ${fixed ? "items-center" : "items-start sm:pt-[12vh]"}`}
      // Only a click that also started outside closes: selecting text and releasing outside must not.
      onPointerDown={(e) => (pressed.current = e.target === e.currentTarget)}
      onClick={(e) => {
        e.stopPropagation();
        if (pressed.current && e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={panel} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={`flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-border bg-bg-elevated shadow-2xl outline-none ${SIZE[size]}`}>
        <header className="flex flex-shrink-0 items-center gap-3 border-b border-border py-2 pl-4 pr-2">
          <h2 className="min-w-0 truncate py-1 text-[15px] font-semibold tracking-tight" title={title}>{title}</h2>
          {tabs}
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-bg-hover hover:text-text">
            <CloseIcon />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">{children}</div>
        {footer && <footer className="flex flex-shrink-0 items-center gap-2 border-t border-border px-4 py-2.5">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <div role="tablist" className="flex flex-shrink-0 gap-0.5 rounded-lg border border-border bg-bg p-0.5">
      {items.map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onChange(k)} className={`rounded-md px-2.5 py-1 text-xs transition-colors ${value === k ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, tip, required, children, className = "mb-3" }: { label: string; hint?: React.ReactNode; tip?: string; required?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="flex items-center gap-1.5 text-xs font-medium text-text-muted">
        <span>
          {label}
          {required && <span className="ml-0.5 text-status-exited">*</span>}
        </span>
        {tip && <Help text={tip} />}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-text-faint">{hint}</span>}
    </label>
  );
}

// One setting per line: name and "?" on the left, control on the right.
export function SettingRow({ label, tip, children }: { label: string; tip: string; children: React.ReactNode }) {
  return (
    <label className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 py-1.5 last:border-b-0">
      <span className="flex min-w-40 flex-1 items-center gap-1.5 text-sm">
        {label}
        <Help text={tip} />
      </span>
      {children}
    </label>
  );
}

// `secondary`: an extra action next to the primary one (e.g. "Create" beside "Create & start").
export function ModalActions({
  onClose,
  onSubmit,
  disabled,
  label,
  secondary,
}: {
  onClose: () => void;
  onSubmit: () => void;
  disabled: boolean;
  label: string;
  secondary?: React.ReactNode;
}) {
  return (
    <>
      <Btn className="ml-auto" onClick={onClose}>
        Cancel
      </Btn>
      {secondary}
      <Btn kind="primary" onClick={onSubmit} disabled={disabled} title="Ctrl+Enter">
        {label}
      </Btn>
    </>
  );
}

export function Btn({ kind = "ghost", ...p }: { kind?: "ghost" | "primary" | "danger" | "destroy" } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = {
    ghost: "border border-border text-text-muted hover:bg-bg-hover hover:text-text",
    primary: "border border-transparent bg-accent font-medium text-white hover:bg-accent-hover",
    danger: "border border-status-exited/40 text-status-exited hover:bg-status-exited/10",
    destroy: "border border-transparent bg-status-exited font-medium text-white hover:bg-status-exited/85",
  }[kind];
  return <button type="button" {...p} className={`flex-shrink-0 rounded-lg px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${look} ${p.className ?? ""}`} />;
}

export function ErrorBanner({ children }: { children: React.ReactNode }) {
  return <div className="mb-3 whitespace-pre-wrap rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{children}</div>;
}

// An API/git error with its hint, git's own output (collapsed) and optional fix buttons.
export function ErrorBox({ error, children }: { error: unknown; children?: React.ReactNode }) {
  const [showDetails, setShowDetails] = useState(false);
  if (!error) return null;
  const e = error instanceof ApiError ? error : null;
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="mb-3 rounded-lg border border-status-exited/30 bg-status-exited/10 px-3 py-2 text-sm">
      <div className="whitespace-pre-wrap text-status-exited">{message}</div>
      {e?.hint && <div className="mt-1 text-xs text-text-muted">{e.hint}</div>}
      {(children || e?.details) && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {children}
          {e?.details && (
            <button type="button" onClick={() => setShowDetails((v) => !v)} className="text-xs text-text-faint underline-offset-2 hover:text-text-muted hover:underline">
              {showDetails ? "Hide details" : "Details"}
            </button>
          )}
        </div>
      )}
      {showDetails && e?.details && (
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-bg p-2 font-mono text-[11px] text-text-muted">{e.details}</pre>
      )}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: React.ReactNode; title?: string; disabled?: boolean }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="mb-4 flex gap-1 rounded-lg border border-border bg-bg p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={`flex-1 rounded-md px-2 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
            value === o.value ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// A workspace's display status (see status.ts) — pulses while the agent works.
export function StatusDot({ status, pulse, className = "" }: { status: DisplayStatus; pulse?: boolean; className?: string }) {
  return (
    <span className={`relative inline-flex h-2 w-2 flex-shrink-0 ${className}`}>
      {pulse && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${DISPLAY_DOT[status]}`} />}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${DISPLAY_DOT[status]}`} />
    </span>
  );
}

/* ---------------- toasts ---------------- */

interface ToastItem {
  id: number;
  message: string;
  kind: "error" | "info";
}
let toasts: ToastItem[] = [];
let nextToastId = 1;
const toastListeners = new Set<() => void>();
const emitToasts = () => toastListeners.forEach((l) => l());

export function toast(message: string, kind: "error" | "info" = "error") {
  const id = nextToastId++;
  toasts = [...toasts, { id, message, kind }];
  emitToasts();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    emitToasts();
  }, 7000);
}

export function Toasts() {
  const items = useSyncExternalStore(
    (cb) => {
      toastListeners.add(cb);
      return () => toastListeners.delete(cb);
    },
    () => toasts,
  );
  if (!items.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[90] flex max-w-sm flex-col gap-2">
      {items.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto rounded-lg border px-3 py-2 text-sm shadow-xl ${
            t.kind === "error" ? "border-status-exited/40 bg-bg-elevated text-status-exited" : "border-border bg-bg-elevated text-text"
          }`}
        >
          {t.message}
        </div>
      ))}
    </div>
  );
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
export const ExternalIcon = ({ size = 12, className }: IconProps) =>
  svg(size, className, <><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><path d="M15 3h6v6M10 14 21 3" /></>);
export const BellIcon = ({ size = 14, className }: IconProps) =>
  svg(size, className, <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></>);
export const SoundIcon = ({ size = 14, className }: IconProps) =>
  svg(size, className, <><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /></>);
export const BroomIcon = ({ size = 16, className }: IconProps) =>
  svg(size, className, <><path d="M19.4 2.6 13 9" /><path d="M11 7.5 16.5 13 13 20.5c-3-1-6.5-3-9-5.5l-1.5-1.5L11 7.5z" /><path d="m7.5 13.5 3 3" /></>);
export const MoreIcon = ({ size = 16, className }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <circle cx="12" cy="5" r="1.5" />
    <circle cx="12" cy="12" r="1.5" />
    <circle cx="12" cy="19" r="1.5" />
  </svg>
);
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
