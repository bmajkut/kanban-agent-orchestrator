import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api.ts";
import { needsAttention, useSeen } from "../attention.ts";
import { useStore } from "../store.ts";
import { displayStatus, fuzzyMatch, type DisplayStatus } from "../status.ts";
import type { Project, TaskSummary } from "../types.ts";
import { SearchIcon, StatusDot } from "../ui.tsx";

interface Item {
  key: string;
  kind: "workspace" | "task" | "project";
  label: string;
  detail: string;
  path: string;
  status?: DisplayStatus;
  attention?: boolean;
}

// Ctrl/Cmd+K: jump to any workspace, task or project by typing part of its name.
export function QuickSwitcher({ projects, onClose, onNavigate }: { projects: Project[]; onClose: () => void; onNavigate: (path: string) => void }) {
  const { workspaces } = useStore();
  const seen = useSeen();
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.listAllTasks().then(setTasks, () => {});
  }, []);

  const items = useMemo(() => {
    const all: Item[] = [
      ...workspaces.map<Item>((w) => ({
        key: `w:${w.id}`,
        kind: "workspace",
        label: w.taskTitle && w.taskTitle !== w.name ? `${w.taskTitle} · ${w.name}` : w.name,
        detail: [w.projectName, w.kind !== "scratch" ? w.branch : null].filter(Boolean).join(" · "),
        path: `/workspaces/${w.id}`,
        status: displayStatus(w),
        attention: needsAttention(w, seen),
      })),
      ...tasks.map<Item>((t) => ({
        key: `t:${t.id}`,
        kind: "task",
        label: t.title,
        detail: `${t.projectName} · ${t.stageName}`,
        path: `/tasks/${t.id}`,
      })),
      ...projects.map<Item>((p) => ({
        key: `p:${p.id}`,
        kind: "project",
        label: p.name,
        detail: p.repoPath ?? "no repository",
        path: `/projects/${p.id}`,
      })),
    ];
    const matches = all.filter((i) => fuzzyMatch(query, i.label, i.detail));
    // Empty query: waiting workspaces first, then the rest as they come.
    if (!query.trim()) matches.sort((a, b) => Number(!!b.attention) - Number(!!a.attention));
    return matches.slice(0, 60);
  }, [workspaces, tasks, projects, query, seen]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const open = (item: Item | undefined) => {
    if (!item) return;
    onClose();
    onNavigate(item.path);
  };

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/60 p-3 pt-[12vh] backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Jump to"
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-bg-elevated shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-4">
          <SearchIcon className="text-text-faint" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex((i) => Math.min(items.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                open(items[index]);
              }
            }}
            placeholder="Jump to a workspace, task or project…"
            aria-label="Jump to a workspace, task or project"
            className="w-full bg-transparent py-3.5 text-sm text-text outline-none placeholder:text-text-faint"
          />
          <kbd className="flex-shrink-0 rounded border border-border-strong px-1.5 text-[11px] text-text-faint">Ctrl K</kbd>
        </div>
        <div ref={listRef} role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
          {items.map((item, i) => (
            <button
              key={item.key}
              role="option"
              aria-selected={i === index}
              data-index={i}
              onMouseMove={() => setIndex(i)}
              onClick={() => open(item)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm ${i === index ? "bg-bg-hover text-text" : "text-text-muted"}`}
            >
              {item.status ? (
                <StatusDot status={item.status} pulse={item.attention} />
              ) : (
                <span className="h-2 w-2 flex-shrink-0 rounded-sm border border-text-faint" />
              )}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <span className="max-w-[45%] flex-shrink-0 truncate text-xs text-text-faint">{item.detail}</span>
              <span className="w-16 flex-shrink-0 text-right text-[10px] uppercase tracking-wide text-text-faint">{item.kind}</span>
            </button>
          ))}
          {items.length === 0 && <div className="px-3 py-6 text-center text-sm text-text-muted">No matches.</div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
