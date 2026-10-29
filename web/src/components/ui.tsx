import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiError } from "../api.ts";
import { STATUS_DOT, type DisplayStatus } from "../status.ts";

/* ---------------- modal keyboard handling ---------------- */

// Open modals, innermost last — Esc / Ctrl+Enter only act on the top one.
const modalStack: number[] = [];
let nextModalId = 1;

export function useModalKeys(onClose: () => void, onSubmit?: () => void) {
  const cb = useRef({ onClose, onSubmit });
  cb.current = { onClose, onSubmit };
  useEffect(() => {
    const id = nextModalId++;
    modalStack.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== id) return;
      if (e.key === "Escape") {
        e.preventDefault();
        cb.current.onClose();
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && cb.current.onSubmit) {
        e.preventDefault();
        cb.current.onSubmit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const i = modalStack.indexOf(id);
      if (i >= 0) modalStack.splice(i, 1);
    };
  }, []);
}

export function Modal({
  title,
  onClose,
  onSubmit,
  wide,
  children,
}: {
  title: React.ReactNode;
  onClose: () => void;
  // Ctrl/Cmd+Enter
  onSubmit?: () => void;
  wide?: boolean;
  children: React.ReactNode;
}) {
  useModalKeys(onClose, onSubmit);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/60 p-3 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div
        className={`my-auto w-full ${wide ? "max-w-2xl" : "max-w-lg"} rounded-2xl border border-border bg-bg-elevated p-5 shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-4 text-base font-semibold tracking-tight">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  required?: boolean;
  children: React.ReactNode;
}) {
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
    <div className="mt-1 flex flex-wrap items-center justify-end gap-2">
      <span className="mr-auto hidden text-xs text-text-faint sm:inline">Ctrl+Enter</span>
      <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover">
        Cancel
      </button>
      {secondary}
      <button onClick={onSubmit} disabled={disabled} className="btn-primary">
        {label}
      </button>
    </div>
  );
}

// An API/git error with its hint, git's own output (collapsed) and optional fix buttons.
export function ErrorBox({ error, children }: { error: unknown; children?: React.ReactNode }) {
  const [showDetails, setShowDetails] = useState(false);
  if (!error) return null;
  const e = error instanceof ApiError ? error : null;
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="mb-3 rounded-lg border border-status-exited/30 bg-status-exited/10 px-3 py-2 text-sm">
      <div className="text-status-exited">{message}</div>
      {e?.hint && <div className="mt-1 text-xs text-text-muted">{e.hint}</div>}
      {(children || e?.details) && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {children}
          {e?.details && (
            <button onClick={() => setShowDetails((v) => !v)} className="text-xs text-text-faint underline-offset-2 hover:text-text-muted hover:underline">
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

export function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 text-sm ${active ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"}`}
    >
      {children}
    </button>
  );
}

export function StatusDot({ status, pulse, className = "" }: { status: DisplayStatus; pulse?: boolean; className?: string }) {
  return (
    <span className={`relative inline-flex h-2 w-2 flex-shrink-0 ${className}`}>
      {pulse && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${STATUS_DOT[status]}`} />}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${STATUS_DOT[status]}`} />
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
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2">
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

const icon = (size: number, children: React.ReactNode, className?: string) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    {children}
  </svg>
);

export const MenuIcon = ({ size = 18 }: { size?: number }) =>
  icon(
    size,
    <>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </>,
  );

export const CloseIcon = ({ size = 18 }: { size?: number }) =>
  icon(
    size,
    <>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </>,
  );

export const GearIcon = ({ size = 16 }: { size?: number }) =>
  icon(
    size,
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </>,
  );

export const BranchIcon = ({ size = 12 }: { size?: number }) =>
  icon(
    size,
    <>
      <line x1="6" y1="3" x2="6" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </>,
    "text-accent",
  );

export const CopyIcon = ({ size = 11 }: { size?: number }) =>
  icon(
    size,
    <>
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>,
  );

export const MoreIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
    <circle cx="12" cy="5" r="1.5" />
    <circle cx="12" cy="12" r="1.5" />
    <circle cx="12" cy="19" r="1.5" />
  </svg>
);

export const BroomIcon = ({ size = 16 }: { size?: number }) =>
  icon(
    size,
    <>
      <path d="M19.4 2.6 13 9" />
      <path d="M11 7.5 16.5 13 13 20.5c-3-1-6.5-3-9-5.5l-1.5-1.5L11 7.5z" />
      <path d="m7.5 13.5 3 3" />
    </>,
  );

export const SearchIcon = ({ size = 14 }: { size?: number }) =>
  icon(
    size,
    <>
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </>,
  );

export const BellIcon = ({ size = 14 }: { size?: number }) =>
  icon(
    size,
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </>,
  );

export const SoundIcon = ({ size = 14 }: { size?: number }) =>
  icon(
    size,
    <>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    </>,
  );

export const ChevronsLeftIcon = ({ size = 16 }: { size?: number }) =>
  icon(
    size,
    <>
      <polyline points="11 17 6 12 11 7" />
      <polyline points="18 17 13 12 18 7" />
    </>,
  );

export const ExternalIcon = ({ size = 12 }: { size?: number }) =>
  icon(
    size,
    <>
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </>,
  );

export const FolderIcon = ({ size = 12 }: { size?: number }) =>
  icon(size, <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />);
