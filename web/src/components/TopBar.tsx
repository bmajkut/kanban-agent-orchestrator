import { useEffect, useMemo, useRef, useState } from "react";
import type { Project, Workspace } from "../types.ts";
import {
  CheckIcon,
  ChevronDownIcon,
  CloneIcon,
  GearIcon,
  PlusIcon,
  SearchIcon,
  STATUS_LABEL,
  STATUS_TEXT,
  statusDot,
} from "../ui.tsx";

export type TopView = "board" | "monitor" | "team" | "task";

// The app's single navigation surface (replaces the old left sidebar): project switcher,
// Board/Monitor views, task search, global Workspaces menu and "+ New task".
export function TopBar({
  projects,
  project,
  view,
  crumb,
  workspaces,
  search,
  onSearch,
  onSelectProject,
  onNewProject,
  onCloneProject,
  onProjectSettings,
  onBoard,
  onMonitor,
  onTeam,
  waitingForMe,
  onNewTask,
  onOpenWorkspace,
  renderWorkspaceMenu,
  extra,
}: {
  projects: Project[];
  project: Project | null;
  view: TopView;
  crumb?: string;
  workspaces: Workspace[];
  search: string;
  onSearch: (q: string) => void;
  onSelectProject: (id: string) => void;
  onNewProject: () => void;
  onCloneProject: () => void;
  onProjectSettings: () => void;
  onBoard: () => void;
  onMonitor: () => void;
  onTeam: () => void;
  waitingForMe: number; // agent team tasks that need the user's decision
  onNewTask: () => void;
  onOpenWorkspace: (w: Workspace) => void;
  renderWorkspaceMenu: (w: Workspace) => React.ReactNode;
  extra?: React.ReactNode; // view-specific controls (e.g. Monitor's layout switch)
}) {
  const [open, setOpen] = useState<"projects" | "workspaces" | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Ctrl/Cmd+K → project switcher, "/" → task search (outside of inputs and terminals).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (!!el.closest(".xterm") || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !el?.closest(".xterm")) {
        e.preventDefault();
        setOpen((o) => (o === "projects" ? null : "projects"));
      } else if (e.key === "/" && !typing && searchRef.current) {
        e.preventDefault();
        searchRef.current.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const running = workspaces.filter((w) => w.runtimeStatus === "running").length;
  const waiting = workspaces.filter((w) => w.runtimeStatus === "waiting-for-input").length;
  const showSearch = !!project && view === "board";

  return (
    <header className="relative z-40 flex h-[52px] flex-shrink-0 items-center gap-2 border-b border-border bg-bg-elevated px-3 sm:gap-3 sm:px-4">
      <button onClick={onBoard} className="flex flex-shrink-0 items-center gap-2" title="Board">
        <span className="flex h-[26px] w-[26px] items-center justify-center rounded-[7px] bg-accent text-xs font-bold text-white">ab</span>
        <span className="hidden font-semibold tracking-tight lg:inline">agent-board</span>
      </button>
      <span className="hidden text-lg text-border-strong sm:inline" aria-hidden="true">/</span>

      {/* project switcher */}
      <div className="relative min-w-0">
        <button
          onClick={() => setOpen((o) => (o === "projects" ? null : "projects"))}
          aria-expanded={open === "projects"}
          aria-haspopup="dialog"
          className={`flex h-[34px] min-w-0 max-w-full items-center gap-2 rounded-lg border px-2.5 text-sm transition-colors sm:max-w-none ${
            open === "projects" ? "border-accent bg-bg-hover ring-2 ring-accent/25" : "border-border-strong bg-bg-panel hover:bg-bg-hover"
          }`}
        >
          {view === "monitor" || view === "team" ? (
            // Monitor and Team show workspaces from every project; picking one here goes to its board.
            <span className="truncate font-semibold" title="This view covers all projects">
              All projects
            </span>
          ) : project ? (
            <>
              <span className={`h-[7px] w-[7px] flex-shrink-0 rounded-full ${project.available === false ? "bg-status-exited" : "bg-status-running"}`} />
              <span className="truncate font-semibold">{project.name}</span>
              <span className="hidden flex-shrink-0 rounded bg-bg-hover px-1.5 py-0.5 font-mono text-[11px] text-text-muted md:inline">{project.defaultBranch}</span>
            </>
          ) : (
            <span className="text-text-muted">Select project</span>
          )}
          <ChevronDownIcon className={`flex-shrink-0 text-text-muted transition-transform ${open === "projects" ? "rotate-180" : ""}`} />
        </button>
        {open === "projects" && (
          <ProjectSwitcher
            projects={projects}
            current={project}
            workspaces={workspaces}
            onClose={() => setOpen(null)}
            onSelect={(id) => {
              setOpen(null);
              onSelectProject(id);
            }}
            onNewProject={() => {
              setOpen(null);
              onNewProject();
            }}
            onCloneProject={() => {
              setOpen(null);
              onCloneProject();
            }}
            onSettings={
              project
                ? () => {
                    setOpen(null);
                    onProjectSettings();
                  }
                : undefined
            }
          />
        )}
      </div>
      {project?.available === false && (
        <span className="hidden flex-shrink-0 rounded-md bg-status-exited/20 px-2 py-0.5 text-xs text-status-exited xl:inline">repo unavailable</span>
      )}

      <nav className="flex flex-shrink-0 gap-0.5 sm:ml-1">
        <NavButton active={view === "board" || view === "task"} onClick={onBoard} className="hidden sm:block">
          Board
        </NavButton>
        <NavButton active={view === "monitor"} onClick={onMonitor}>
          Monitor
        </NavButton>
        <NavButton active={view === "team"} onClick={onTeam}>
          Team
          {waitingForMe > 0 && (
            <span title="Waiting for me" className="ml-1.5 rounded-full bg-status-waiting/20 px-1.5 text-[11px] text-status-waiting">
              {waitingForMe}
            </span>
          )}
        </NavButton>
      </nav>
      {crumb && (
        <span className="hidden min-w-0 truncate text-sm text-text-muted xl:inline">
          <span className="mr-2 text-border-strong">/</span>
          {crumb}
        </span>
      )}

      <div className="flex-1" />

      {showSearch && (
        <label className="hidden h-[34px] w-60 flex-shrink-0 items-center gap-2 rounded-lg border border-border bg-bg px-2.5 text-text-muted focus-within:border-accent lg:flex">
          <SearchIcon />
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                onSearch("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Search tasks…"
            aria-label="Search tasks"
            className="min-w-0 flex-1 border-0 bg-transparent text-sm text-text outline-none placeholder:text-text-faint"
          />
          <kbd className="rounded border border-border-strong px-1 text-[11px]">/</kbd>
        </label>
      )}

      {extra}

      {/* global workspaces */}
      <div className="relative flex-shrink-0">
        <button
          onClick={() => setOpen((o) => (o === "workspaces" ? null : "workspaces"))}
          aria-expanded={open === "workspaces"}
          className={`flex h-[34px] items-center gap-2 rounded-lg border px-2.5 text-sm transition-colors ${
            open === "workspaces" ? "border-accent bg-bg-hover" : "border-border-strong hover:bg-bg-hover"
          }`}
        >
          <span className="hidden sm:inline">Workspaces</span>
          {running > 0 && (
            <span className="flex items-center gap-1 rounded-full bg-status-running/15 px-2 py-px text-[11px] text-status-running">
              <span className="h-1.5 w-1.5 rounded-full bg-status-running" />
              {running}
              <span className="hidden md:inline"> running</span>
            </span>
          )}
          {waiting > 0 && (
            <span className="flex items-center gap-1 rounded-full bg-status-waiting/15 px-2 py-px text-[11px] text-status-waiting">
              <span className="h-1.5 w-1.5 rounded-full bg-status-waiting" />
              {waiting}
              <span className="hidden md:inline"> waiting</span>
            </span>
          )}
          {running + waiting === 0 && <span className="text-xs text-text-faint">{workspaces.length}</span>}
        </button>
        {open === "workspaces" && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(null)} />
            <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-[min(420px,calc(100vw-24px))] rounded-xl border border-border-strong bg-bg-panel p-1.5 shadow-2xl">
              <div className="px-2.5 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wider text-text-faint">Active workspaces</div>
              <div className="max-h-[60vh] overflow-y-auto">
                {workspaces.map((w) => (
                  <div key={w.id} className="group relative">
                    <button
                      onClick={() => {
                        setOpen(null);
                        onOpenWorkspace(w);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg py-2 pl-2.5 pr-9 text-left hover:bg-bg-hover"
                    >
                      <span className={`h-2 w-2 flex-shrink-0 rounded-full ${statusDot(w.runtimeStatus)}`} />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-sm">{w.taskTitle || w.name}</span>
                        <span className="truncate text-[11px] text-text-faint">
                          {w.projectName && <span className="text-accent-hover/80">{w.projectName}</span>}
                          {w.projectName && " · "}
                          <span className="font-mono">{w.branch}</span>
                        </span>
                      </span>
                      <span className={`flex-shrink-0 text-xs ${STATUS_TEXT[w.runtimeStatus] ?? "text-text-muted"}`}>{STATUS_LABEL[w.runtimeStatus]}</span>
                    </button>
                    {renderWorkspaceMenu(w)}
                  </div>
                ))}
                {workspaces.length === 0 && <p className="px-2.5 py-3 text-sm text-text-muted">No active workspaces.</p>}
              </div>
            </div>
          </>
        )}
      </div>

      {project && (
        <button
          onClick={onNewTask}
          className="flex h-[34px] flex-shrink-0 items-center gap-1 rounded-lg bg-accent px-2.5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover sm:px-3.5"
        >
          <PlusIcon size={14} />
          <span className="hidden sm:inline">New task</span>
        </button>
      )}
    </header>
  );
}

function NavButton({ active, onClick, className = "", children }: { active: boolean; onClick: () => void; className?: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`${className} rounded-md px-1.5 py-1.5 text-sm transition-colors sm:px-3 ${active ? "bg-bg-hover font-medium text-text" : "text-text-muted hover:text-text"}`}
    >
      {children}
    </button>
  );
}

function ProjectSwitcher({
  projects,
  current,
  workspaces,
  onClose,
  onSelect,
  onNewProject,
  onCloneProject,
  onSettings,
}: {
  projects: Project[];
  current: Project | null;
  workspaces: Workspace[];
  onClose: () => void;
  onSelect: (id: string) => void;
  onNewProject: () => void;
  onCloneProject: () => void;
  onSettings?: () => void;
}) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? projects.filter((p) => p.name.toLowerCase().includes(s) || p.repoPath.toLowerCase().includes(s)) : projects;
  }, [q, projects]);

  const summary = (p: Project): { text: string; cls: string } => {
    if (p.available === false) return { text: "repo unavailable", cls: "text-status-exited" };
    const ws = workspaces.filter((w) => w.projectName === p.name);
    const r = ws.filter((w) => w.runtimeStatus === "running").length;
    const wt = ws.filter((w) => w.runtimeStatus === "waiting-for-input").length;
    const parts = [r && `${r} running`, wt && `${wt} waiting`].filter(Boolean);
    if (parts.length) return { text: parts.join(" · "), cls: wt ? "text-status-waiting" : "text-status-running" };
    return { text: ws.length ? `${ws.length} idle` : "", cls: "text-text-faint" };
  };

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div role="dialog" aria-label="Switch project" className="absolute left-0 top-[calc(100%+6px)] z-50 w-[min(440px,calc(100vw-24px))] overflow-hidden rounded-xl border border-border-strong bg-bg-panel shadow-2xl">
        <label className="flex items-center gap-2 border-b border-border px-3.5 py-3 text-text-muted">
          <SearchIcon size={15} />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setHi(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setHi((h) => Math.min(h + 1, filtered.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHi((h) => Math.max(h - 1, 0));
              } else if (e.key === "Enter" && filtered[hi]) onSelect(filtered[hi].id);
            }}
            placeholder="Find project…"
            aria-label="Find project"
            className="min-w-0 flex-1 border-0 bg-transparent text-sm text-text outline-none placeholder:text-text-faint"
          />
          <kbd className="rounded border border-border-strong px-1.5 text-[11px]">Ctrl K</kbd>
        </label>
        <div className="max-h-[50vh] overflow-y-auto px-1.5 pb-1 pt-2">
          <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-text-faint">Projects</div>
          {filtered.map((p, i) => {
            const s = summary(p);
            const isCurrent = current?.id === p.id;
            return (
              <button
                key={p.id}
                onClick={() => onSelect(p.id)}
                onMouseEnter={() => setHi(i)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left ${hi === i || isCurrent ? "bg-bg-hover" : ""}`}
              >
                <span className={`h-[7px] w-[7px] flex-shrink-0 rounded-full ${p.available === false ? "bg-status-exited" : "bg-status-running"}`} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium">{p.name}</span>
                  <span className="truncate font-mono text-[11px] text-text-faint">{p.repoPath}</span>
                </span>
                {s.text && <span className={`flex-shrink-0 text-xs ${s.cls}`}>{s.text}</span>}
                {isCurrent && <CheckIcon className="flex-shrink-0 text-accent-hover" />}
              </button>
            );
          })}
          {filtered.length === 0 && <p className="px-2.5 py-3 text-sm text-text-muted">{projects.length ? "No matching projects." : "No projects yet."}</p>}
        </div>
        <div className="flex flex-col border-t border-border p-1.5">
          <MenuRow icon={<PlusIcon className="text-accent-hover" />} onClick={onNewProject} hint="new repo or existing folder">
            New project
          </MenuRow>
          <MenuRow icon={<CloneIcon className="text-text-muted" />} onClick={onCloneProject}>
            Clone from git URL
          </MenuRow>
          {onSettings && (
            <MenuRow icon={<GearIcon className="text-text-muted" />} onClick={onSettings}>
              Project settings
            </MenuRow>
          )}
        </div>
      </div>
    </>
  );
}

function MenuRow({ icon, onClick, hint, children }: { icon: React.ReactNode; onClick: () => void; hint?: string; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-bg-hover">
      {icon}
      {children}
      {hint && <span className="ml-auto text-xs text-text-faint">{hint}</span>}
    </button>
  );
}
