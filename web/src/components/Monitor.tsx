import { useEffect, useState } from "react";
import type { Workspace } from "../types.ts";
import { Activity } from "../team/Activity.tsx";
import { Terminal } from "./Terminal.tsx";
import { CloseIcon, ChevronDownIcon, ExpandIcon, PlusIcon, SearchIcon, STATUS_LABEL, STATUS_TEXT, statusDot } from "../ui.tsx";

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
                    {w.projectName && (
                      <span className="hidden max-w-[160px] flex-shrink-0 truncate rounded bg-accent/15 px-1.5 py-px text-[11px] text-[#b9b0ff] sm:inline">{w.projectName}</span>
                    )}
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
                  <TileButton label="Open in full view" onClick={() => onOpenWorkspace(w)}>
                    <ExpandIcon size={14} />
                  </TileButton>
                  <TileButton label="Close this window" onClick={() => close(i)}>
                    <CloseIcon size={14} />
                  </TileButton>
                </>
              )}
            </div>

            <div className="min-h-0 flex-1">
              {w?.agentId && !w.takenOver ? (
                <Activity key={w.id} workspaceId={w.id} />
              ) : w ? (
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
                <WorkspacePicker
                  windowNum={i + 1}
                  options={options}
                  visible={visible}
                  current={i}
                  onPick={(wid) => assign(i, wid)}
                  onClose={() => setPicker(null)}
                />
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}

const PROJECT_FILTER_KEY = "agent-board:monitor-project";

// The per-window list: workspaces from every project, searchable, filterable by project and
// grouped by project. Picking one that another window already shows swaps the two windows.
function WorkspacePicker({
  windowNum,
  options,
  visible,
  current,
  onPick,
  onClose,
}: {
  windowNum: number;
  options: Workspace[];
  visible: (string | null)[];
  current: number;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [proj, setProj] = useState<string | null>(() => localStorage.getItem(PROJECT_FILTER_KEY));
  const projectOf = (w: Workspace) => w.projectName || "Other";
  const projects = [...new Set(options.map(projectOf))].sort((a, b) => a.localeCompare(b));
  const activeProj = proj && projects.includes(proj) ? proj : null;
  const q = query.trim().toLowerCase();
  const matches = options.filter(
    (w) =>
      (!activeProj || projectOf(w) === activeProj) &&
      (!q || [w.taskTitle, w.name, w.branch, w.projectName].some((x) => x?.toLowerCase().includes(q))),
  );
  const groups = projects.map((p) => ({ name: p, items: matches.filter((w) => projectOf(w) === p) })).filter((g) => g.items.length);
  const pickProject = (p: string | null) => {
    setProj(p);
    if (p) localStorage.setItem(PROJECT_FILTER_KEY, p);
    else localStorage.removeItem(PROJECT_FILTER_KEY);
  };
  const chip = (active: boolean) =>
    `h-6 flex-shrink-0 rounded-full border px-2.5 text-xs ${active ? "border-accent bg-accent/20 text-text" : "border-border-strong text-text-muted hover:text-text"}`;

  return (
    <div
      role="dialog"
      aria-label={`Choose workspace for window ${windowNum}`}
      className="absolute left-2 top-11 z-30 flex max-h-[calc(100%-52px)] w-[min(420px,calc(100%-16px))] flex-col rounded-[10px] border border-border-strong bg-bg-panel shadow-2xl"
    >
      <div className="flex flex-shrink-0 items-center gap-2 border-b border-border px-2.5 py-2">
        <SearchIcon size={14} className="flex-shrink-0 text-text-muted" />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && matches[0]) onPick(matches[0].id);
          }}
          placeholder="Search tasks in all projects…"
          aria-label="Search tasks"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-text-faint"
        />
        <span className="flex-shrink-0 text-[11px] text-text-faint">window {windowNum}</span>
        <button onClick={onClose} aria-label="Close list" className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-bg-hover hover:text-text">
          <CloseIcon size={13} />
        </button>
      </div>
      {projects.length > 1 && (
        <div role="group" aria-label="Filter by project" className="flex flex-shrink-0 flex-wrap gap-1 px-2.5 pb-1 pt-2">
          <button onClick={() => pickProject(null)} aria-pressed={!activeProj} className={chip(!activeProj)}>
            All projects <span className="text-text-faint">{options.length}</span>
          </button>
          {projects.map((p) => (
            <button key={p} onClick={() => pickProject(p)} aria-pressed={activeProj === p} className={chip(activeProj === p)}>
              {p} <span className="text-text-faint">{options.filter((w) => projectOf(w) === p).length}</span>
            </button>
          ))}
        </div>
      )}
      <div role="listbox" className="min-h-0 overflow-y-auto px-1.5 pb-1.5 pt-1">
        {groups.map((g) => (
          <div key={g.name}>
            <div className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-text-faint">{g.name}</div>
            {g.items.map((o) => {
              const at = visible.indexOf(o.id);
              return (
                <button
                  key={o.id}
                  role="option"
                  aria-selected={at === current}
                  onClick={() => onPick(o.id)}
                  className={`flex w-full items-center gap-2.5 rounded-md px-2 py-[7px] text-left hover:bg-bg-hover ${at === current ? "bg-bg-hover" : ""}`}
                >
                  <span className={`h-2 w-2 flex-shrink-0 rounded-full ${statusDot(o.runtimeStatus)}`} />
                  <span className="flex min-w-0 flex-1 flex-col gap-px">
                    <span className="truncate text-sm font-medium">{o.taskTitle || o.name}</span>
                    <span className="truncate text-[11px] text-text-faint">
                      {STATUS_LABEL[o.runtimeStatus]} · <span className="font-mono">{o.branch}</span>
                    </span>
                  </span>
                  {at !== -1 && <span className="flex-shrink-0 text-[11px] text-text-faint">{at === current ? "shown here" : `in window ${at + 1}`}</span>}
                </button>
              );
            })}
          </div>
        ))}
        {options.length === 0 && <p className="px-2 py-3 text-sm text-text-muted">No active workspaces — start one from a task.</p>}
        {options.length > 0 && matches.length === 0 && <p className="px-2 py-3 text-sm text-text-muted">Nothing matches.</p>}
      </div>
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
