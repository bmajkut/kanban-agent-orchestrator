import { createContext, useContext, useState } from "react";
import { needsAttention, notificationsSupported, setNotifySettings, useNotifySettings, useSeen } from "../attention.ts";
import { useStore } from "../store.ts";
import { ago, displayStatus } from "../status.ts";
import type { Project } from "../types.ts";
import { useSidebarWidth } from "../useSidebarWidth.ts";
import { AccordionSection } from "./AccordionSection.tsx";
import { BellIcon, ChevronsLeftIcon, CloseIcon, MenuIcon, SearchIcon, SoundIcon, StatusDot } from "./ui.tsx";
import { WorkspaceActionsMenu } from "./WorkspaceActionsMenu.tsx";

// Opening the sidebar from page headers: always on small screens (drawer), and on desktop
// when the user collapsed it.
export const SidebarContext = createContext<{ open: () => void; collapsed: boolean }>({ open: () => {}, collapsed: false });

export function SidebarButton() {
  const { open, collapsed } = useContext(SidebarContext);
  return (
    <button
      onClick={open}
      title="Show panel"
      className={`-ml-1 flex-shrink-0 rounded-md p-1.5 text-text-muted transition-colors hover:bg-bg-hover hover:text-text ${collapsed ? "" : "md:hidden"}`}
    >
      <MenuIcon />
    </button>
  );
}

export function Sidebar({
  projects,
  activeProjectId,
  activeWorkspaceId,
  drawerOpen,
  collapsed,
  onCloseDrawer,
  onToggleCollapsed,
  onNavigate,
  onNewProject,
  onSearch,
}: {
  projects: Project[];
  activeProjectId: string | null;
  activeWorkspaceId: string | null;
  drawerOpen: boolean;
  collapsed: boolean;
  onCloseDrawer: () => void;
  onToggleCollapsed: () => void;
  onNavigate: (path: string) => void;
  onNewProject: () => void;
  onSearch: () => void;
}) {
  const { workspaces, connected } = useStore();
  const seen = useSeen();
  const settings = useNotifySettings();
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [workspacesOpen, setWorkspacesOpen] = useState(true);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const { width, startResize } = useSidebarWidth("agent-board:project-sidebar-width", 260);

  const attention = workspaces.filter((w) => needsAttention(w, seen));
  const running = workspaces.filter((w) => w.live).length;
  // Collapsed on desktop = a drawer there too.
  const drawerClasses = collapsed
    ? "fixed inset-y-0 left-0 z-40 transition-transform duration-200"
    : "fixed inset-y-0 left-0 z-40 transition-transform duration-200 md:static md:z-auto md:translate-x-0 md:transition-none";

  return (
    <>
      {drawerOpen && <div className={`fixed inset-0 z-30 bg-black/50 ${collapsed ? "" : "md:hidden"}`} onClick={onCloseDrawer} />}
      <aside
        style={{ width }}
        className={`${drawerClasses} flex max-w-[90vw] flex-shrink-0 flex-col overflow-y-auto border-r border-border bg-bg-elevated ${
          drawerOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center gap-2 px-4 py-3.5">
          <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-accent-hover text-sm font-bold text-white">
            ab
          </div>
          <span className="font-semibold tracking-tight">agent-board</span>
          <button onClick={onSearch} title="Jump to… (Ctrl+K)" className="ml-auto rounded-md p-1.5 text-text-faint hover:bg-bg-hover hover:text-text">
            <SearchIcon />
          </button>
          <button
            onClick={onCloseDrawer}
            className={`rounded-md p-1 text-text-muted hover:bg-bg-hover hover:text-text ${collapsed ? "" : "md:hidden"}`}
            title="Close panel"
          >
            <CloseIcon />
          </button>
          <button
            onClick={onToggleCollapsed}
            className="hidden rounded-md p-1 text-text-faint hover:bg-bg-hover hover:text-text md:block"
            title={collapsed ? "Keep the panel open" : "Collapse the panel (more room for the terminal)"}
          >
            <span className={`block ${collapsed ? "rotate-180" : ""}`}>
              <ChevronsLeftIcon />
            </span>
          </button>
        </div>

        {attention.length > 0 && (
          <div className="mx-2 mb-2 rounded-lg border border-status-waiting/30 bg-status-waiting/5 p-1">
            <div className="px-2 pb-1 pt-1.5 text-xs font-medium uppercase tracking-wide text-status-waiting">
              Waiting for you ({attention.length})
            </div>
            {attention.map((w) => (
              <button
                key={w.id}
                onClick={() => onNavigate(`/workspaces/${w.id}`)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-text hover:bg-bg-hover"
              >
                <StatusDot status="waiting" pulse />
                <span className="min-w-0 flex-1 truncate">{w.name}</span>
                <span className="flex-shrink-0 text-[11px] text-text-faint">{ago(w.runtimeStatusAt)}</span>
              </button>
            ))}
          </div>
        )}

        <AccordionSection title="Projects" open={projectsOpen} onToggle={() => setProjectsOpen((v) => !v)}>
          <div className="px-2 pb-2">
            <button onClick={onNewProject} className="btn-primary mb-1 w-full px-3">
              + New project
            </button>
            {projects.map((p) => {
              const active = activeProjectId === p.id && !activeWorkspaceId;
              const waiting = attention.filter((w) => w.projectId === p.id).length;
              return (
                <button
                  key={p.id}
                  onClick={() => onNavigate(`/projects/${p.id}`)}
                  className={`relative mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                    active ? "bg-bg-hover text-text" : "text-text-muted hover:bg-bg-panel hover:text-text"
                  }`}
                >
                  {active && <span className="absolute left-0 top-1.5 h-[calc(100%-12px)] w-0.5 rounded-full bg-accent" />}
                  <span
                    className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${
                      !p.hasRepo ? "border border-text-faint" : p.available === false ? "bg-status-exited" : "bg-status-running"
                    }`}
                  />
                  <span className="truncate">{p.name}</span>
                  {!p.hasRepo && <span className="flex-shrink-0 text-[10px] text-text-faint">no repo</span>}
                  {waiting > 0 && (
                    <span className="ml-auto flex-shrink-0 rounded-full bg-status-waiting/20 px-1.5 text-[11px] text-status-waiting">{waiting}</span>
                  )}
                </button>
              );
            })}
            {projects.length === 0 && <p className="px-3 py-3 text-sm text-text-muted">No projects.</p>}
          </div>
        </AccordionSection>

        <AccordionSection
          title={`Workspaces (${workspaces.length}${running ? ` · ${running} running` : ""})`}
          open={workspacesOpen}
          onToggle={() => setWorkspacesOpen((v) => !v)}
        >
          <div className="px-2 pb-2">
            {workspaces.map((w) => {
              const st = displayStatus(w);
              const active = activeWorkspaceId === w.id;
              return (
                <div key={w.id} className="group relative mb-0.5">
                  <button
                    onClick={() => onNavigate(`/workspaces/${w.id}`)}
                    className={`flex w-full flex-col gap-0.5 rounded-lg py-2 pl-3 pr-8 text-left text-sm transition-colors ${
                      active ? "bg-bg-hover text-text" : "text-text-muted hover:bg-bg-panel hover:text-text"
                    }`}
                  >
                    {active && <span className="absolute left-0 top-1.5 h-[calc(100%-12px)] w-0.5 rounded-full bg-accent" />}
                    <div className="flex items-center gap-2.5">
                      <StatusDot status={st} pulse={st === "working"} />
                      <span className="truncate">{w.name}</span>
                    </div>
                    <span className="truncate pl-[18px] text-[11px] text-text-faint">
                      {w.projectName && <span className="text-accent/70">{w.projectName}</span>}
                      {w.kind !== "scratch" && w.branch && (
                        <>
                          {" · "}
                          <span className="font-mono">{w.branch}</span>
                        </>
                      )}
                      {w.lastActivity ? ` · ${ago(w.lastActivity)}` : ""}
                    </span>
                  </button>
                  <WorkspaceActionsMenu workspace={w} open={menuFor === w.id} onToggle={() => setMenuFor((cur) => (cur === w.id ? null : w.id))} />
                </div>
              );
            })}
            {workspaces.length === 0 && <p className="px-3 py-3 text-sm text-text-muted">No active workspaces.</p>}
          </div>
        </AccordionSection>

        <div className="mt-auto flex items-center gap-1 border-t border-border px-3 py-2 text-xs">
          <Toggle
            on={settings.desktop}
            disabled={!notificationsSupported()}
            title={
              notificationsSupported()
                ? "Desktop notification when an agent starts waiting for you"
                : "Desktop notifications need HTTPS (or localhost) — see the README"
            }
            onClick={() => setNotifySettings({ desktop: !settings.desktop })}
          >
            <BellIcon /> Notify
          </Toggle>
          <Toggle on={settings.sound} title="Play a sound when an agent starts waiting for you" onClick={() => setNotifySettings({ sound: !settings.sound })}>
            <SoundIcon /> Sound
          </Toggle>
          <span
            className="ml-auto flex items-center gap-1.5 text-text-faint"
            title={connected ? "Live updates connected" : "Reconnecting to the server…"}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-status-running" : "animate-pulse bg-status-waiting"}`} />
            {connected ? "live" : "offline"}
          </span>
        </div>
      </aside>
      {!collapsed && (
        <div onMouseDown={startResize} title="Drag to resize" className="hidden w-1.5 flex-shrink-0 cursor-col-resize md:block">
          <div className="mx-auto h-full w-px bg-transparent transition-colors hover:bg-accent/50" />
        </div>
      )}
    </>
  );
}

function Toggle({
  on,
  disabled,
  title,
  onClick,
  children,
}: {
  on: boolean;
  disabled?: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`flex items-center gap-1 rounded-md px-2 py-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        on ? "bg-accent/15 text-accent" : "text-text-faint hover:bg-bg-hover hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}
