import { useEffect, useState } from "react";
import type { Workspace } from "../types.ts";
import { Terminal } from "./Terminal.tsx";
import { CloseIcon, ChevronDownIcon, ExpandIcon, PlusIcon, STATUS_LABEL, STATUS_TEXT, statusDot } from "../ui.tsx";

const STORE_KEY = "agent-board:monitor";
const MAX_SLOTS = 6;
export const MONITOR_LAYOUTS = [1, 2, 4, 6] as const;
export type MonitorLayout = (typeof MONITOR_LAYOUTS)[number];

type Saved = { layout: MonitorLayout; slots: (string | null)[] };

function loadSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || "");
    if (MONITOR_LAYOUTS.includes(s.layout) && Array.isArray(s.slots)) {
      return { layout: s.layout, slots: Array.from({ length: MAX_SLOTS }, (_, i) => (typeof s.slots[i] === "string" ? s.slots[i] : null)) };
    }
  } catch {
    /* first visit / corrupt — defaults */
  }
  return { layout: 4, slots: Array(MAX_SLOTS).fill(null) };
}

const GRID: Record<MonitorLayout, string> = {
  1: "md:grid-cols-1 md:grid-rows-1",
  2: "md:grid-cols-2 md:grid-rows-1",
  4: "md:grid-cols-2 md:grid-rows-2",
  6: "md:grid-cols-2 md:grid-rows-3 xl:grid-cols-3 xl:grid-rows-2",
};

const ATTENTION: Record<string, number> = { "waiting-for-input": 0, running: 1, idle: 2, exited: 3 };

// Monitor (/monitor): several workspaces' live terminals side by side. Every window picks its
// own workspace; closing a window leaves it empty (black) without reflowing the others. Only the
// active window (last clicked) takes keyboard input and sizes the PTY — the rest are previews.
export function Monitor({
  workspaces,
  layout,
  onOpenWorkspace,
}: {
  workspaces: Workspace[];
  layout: MonitorLayout;
  onOpenWorkspace: (w: Workspace) => void;
}) {
  const [slots, setSlots] = useState<(string | null)[]>(() => loadSaved().slots);
  const [picker, setPicker] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);

  useEffect(() => {
    localStorage.setItem(STORE_KEY, JSON.stringify({ layout, slots }));
  }, [layout, slots]);

  // First visit: fill windows with the workspaces that most need attention.
  useEffect(() => {
    if (!workspaces.length || slots.some(Boolean) || localStorage.getItem(STORE_KEY + ":seeded")) return;
    localStorage.setItem(STORE_KEY + ":seeded", "1");
    const sorted = [...workspaces].sort((a, b) => (ATTENTION[a.runtimeStatus] ?? 9) - (ATTENTION[b.runtimeStatus] ?? 9));
    setSlots(Array.from({ length: MAX_SLOTS }, (_, i) => sorted[i]?.id ?? null));
  }, [workspaces.length]);

  useEffect(() => {
    if (picker === null) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPicker(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picker]);

  const visible = slots.slice(0, layout);
  const byId = new Map(workspaces.map((w) => [w.id, w]));
  const options = [...workspaces].sort((a, b) => (ATTENTION[a.runtimeStatus] ?? 9) - (ATTENTION[b.runtimeStatus] ?? 9));

  const assign = (i: number, wid: string) => {
    setSlots((cur) => {
      const s = [...cur];
      const at = s.slice(0, layout).indexOf(wid);
      if (at !== -1 && at !== i) s[at] = s[i]; // already shown elsewhere → swap the two windows
      s[i] = wid;
      return s;
    });
    setPicker(null);
    setFocused(i);
  };

  const close = (i: number) => {
    setSlots((cur) => cur.map((x, j) => (j === i ? null : x)));
    setPicker(null);
    setFocused((f) => (f === i ? null : f));
  };

  return (
    <div className={`grid min-h-0 flex-1 auto-rows-[minmax(320px,1fr)] grid-cols-1 gap-2 overflow-y-auto p-2 md:auto-rows-auto md:overflow-hidden ${GRID[layout]}`}>
      {visible.map((id, i) => {
        const w = id ? byId.get(id) ?? null : null;
        const isFocused = !!w && focused === i;
        const waiting = w?.runtimeStatus === "waiting-for-input";
        return (
          <section
            key={i}
            aria-label={`Window ${i + 1}`}
            className={`relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[10px] border bg-black ${
              isFocused ? "border-accent ring-2 ring-accent/30" : waiting ? "border-status-waiting/60" : "border-border"
            }`}
          >
            <div className="flex h-10 flex-shrink-0 items-center gap-2 border-b border-border bg-bg-elevated pl-2 pr-1.5">
              <span className="w-4 text-center font-mono text-[11px] text-text-faint">{i + 1}</span>
              <button
                onClick={() => setPicker((p) => (p === i ? null : i))}
                aria-haspopup="listbox"
                aria-expanded={picker === i}
                className="flex h-[30px] min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-bg-hover"
              >
                {w ? (
                  <>
                    <span className={`h-2 w-2 flex-shrink-0 rounded-full ${statusDot(w.runtimeStatus)}`} />
                    <span className="truncate font-medium">{w.taskTitle || w.name}</span>
                    <span className={`hidden flex-shrink-0 text-xs sm:inline ${STATUS_TEXT[w.runtimeStatus]}`}>{STATUS_LABEL[w.runtimeStatus]}</span>
                  </>
                ) : (
                  <span className="text-text-muted">Empty window</span>
                )}
                <ChevronDownIcon size={13} className="flex-shrink-0 text-text-muted" />
              </button>
              {w && <span className="hidden min-w-0 truncate font-mono text-[11px] text-text-faint lg:inline">{w.branch}</span>}
              <div className="flex-1" />
              {isFocused && <span className="hidden flex-shrink-0 rounded-full bg-accent/20 px-2 py-0.5 text-[11px] text-[#c4bcff] sm:inline">typing here</span>}
              {w && (
                <>
                  <TileButton label="Open task full screen" onClick={() => onOpenWorkspace(w)}>
                    <ExpandIcon size={14} />
                  </TileButton>
                  <TileButton label="Close this window" onClick={() => close(i)}>
                    <CloseIcon size={14} />
                  </TileButton>
                </>
              )}
            </div>

            <div className="min-h-0 flex-1">
              {w ? (
                <Terminal
                  key={w.id}
                  workspaceId={w.id}
                  controlSize={isFocused}
                  ptySize={w.ptySize}
                  onFocus={() => setFocused(i)}
                />
              ) : (
                <div className="flex h-full items-center justify-center">
                  <button
                    onClick={() => setPicker(i)}
                    className="flex h-[34px] items-center gap-1.5 rounded-lg border border-dashed border-border-strong px-3.5 text-sm text-text-faint hover:bg-bg-hover hover:text-text"
                  >
                    <PlusIcon size={14} /> Choose a task
                  </button>
                </div>
              )}
            </div>

            {picker === i && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setPicker(null)} />
                <div
                  role="listbox"
                  aria-label={`Choose workspace for window ${i + 1}`}
                  className="absolute left-2 top-11 z-30 max-h-[calc(100%-52px)] w-[min(380px,calc(100%-16px))] overflow-y-auto rounded-[10px] border border-border-strong bg-bg-panel p-1.5 shadow-2xl"
                >
                  <div className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wider text-text-faint">Show in window {i + 1}</div>
                  {options.map((o) => {
                    const at = visible.indexOf(o.id);
                    return (
                      <button
                        key={o.id}
                        role="option"
                        aria-selected={at === i}
                        onClick={() => assign(i, o.id)}
                        className={`flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left hover:bg-bg-hover ${at === i ? "bg-bg-hover" : ""}`}
                      >
                        <span className={`h-2 w-2 flex-shrink-0 rounded-full ${statusDot(o.runtimeStatus)}`} />
                        <span className="flex min-w-0 flex-1 flex-col gap-px">
                          <span className="truncate text-sm font-medium">{o.taskTitle || o.name}</span>
                          <span className="truncate text-[11px] text-text-faint">
                            {o.projectName} · {STATUS_LABEL[o.runtimeStatus]}
                          </span>
                        </span>
                        {at !== -1 && <span className="flex-shrink-0 text-[11px] text-text-faint">{at === i ? "shown here" : `in window ${at + 1}`}</span>}
                      </button>
                    );
                  })}
                  {options.length === 0 && <p className="px-2 py-3 text-sm text-text-muted">No active workspaces — start one from a task.</p>}
                </div>
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function useMonitorLayout() {
  const [layout, setLayout] = useState<MonitorLayout>(() => loadSaved().layout);
  return { layout, setLayout };
}

export function LayoutSwitch({ layout, onChange }: { layout: MonitorLayout; onChange: (l: MonitorLayout) => void }) {
  return (
    <div role="group" aria-label="Number of windows" className="flex gap-0.5 rounded-lg border border-border bg-bg p-0.5">
      {MONITOR_LAYOUTS.map((n) => (
        <button
          key={n}
          onClick={() => onChange(n)}
          aria-pressed={layout === n}
          className={`h-7 min-w-[32px] rounded-md text-sm font-medium ${layout === n ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"}`}
        >
          {n}
        </button>
      ))}
    </div>
  );
}

function TileButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-bg-hover hover:text-text"
    >
      {children}
    </button>
  );
}
