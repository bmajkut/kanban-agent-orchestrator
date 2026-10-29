import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { needsAttention, startNotifier, useSeen } from "./attention.ts";
import { Board } from "./components/Board.tsx";
import { NewProjectModal } from "./components/ProjectModals.tsx";
import { QuickSwitcher } from "./components/QuickSwitcher.tsx";
import { Sidebar, SidebarButton, SidebarContext } from "./components/Sidebar.tsx";
import { TaskModal } from "./components/TaskModal.tsx";
import { Toasts } from "./components/ui.tsx";
import { WorkspaceActionsProvider } from "./components/WorkspaceActions.tsx";
import { WorkspaceView } from "./components/WorkspaceView.tsx";
import { navigate, usePath } from "./router.ts";
import { startStore, useStore } from "./store.ts";
import type { Project, Stage, Task, Workspace } from "./types.ts";

type Route =
  | { name: "home" }
  | { name: "project"; projectId: string }
  | { name: "task"; taskId: string }
  | { name: "workspace"; workspaceId: string };

function parseRoute(path: string): Route {
  const seg = path.split("/").filter(Boolean);
  if (seg[0] === "projects" && seg[1]) return { name: "project", projectId: seg[1] };
  if (seg[0] === "tasks" && seg[1]) return { name: "task", taskId: seg[1] };
  if (seg[0] === "workspaces" && seg[1]) return { name: "workspace", workspaceId: seg[1] };
  return { name: "home" };
}

const COLLAPSED_KEY = "agent-board:sidebar-collapsed";

// The tab icon gets an amber dot while an agent is waiting — visible even in a pinned tab.
const favicon = (dot: boolean) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='#7c6cf0'/>` +
      `<text x='16' y='21.5' font-family='Arial,sans-serif' font-size='15' font-weight='700' fill='white' text-anchor='middle'>ab</text>` +
      (dot ? `<circle cx='26' cy='6' r='6' fill='#e0a92e' stroke='#0b0b0f' stroke-width='2'/>` : "") +
      `</svg>`,
  );

export function App() {
  const route = parseRoute(usePath());
  const { workspaces } = useStore();
  const seen = useSeen();
  const [projects, setProjects] = useState<Project[]>([]);
  const [showNewProject, setShowNewProject] = useState(false);
  const [switcher, setSwitcher] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === "1");

  const loadProjects = () => api.listProjects().then(setProjects, () => {});

  useEffect(() => {
    startStore();
    startNotifier();
    loadProjects();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopPropagation();
        setSwitcher((v) => !v);
      }
    };
    // Capture phase: the terminal would otherwise swallow the shortcut.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const waiting = workspaces.filter((w) => needsAttention(w, seen)).length;
  useEffect(() => {
    document.title = waiting ? `(${waiting}) agent-board` : "agent-board";
    const icon = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (icon) icon.href = favicon(waiting > 0);
  }, [waiting]);

  const setCollapsedPersist = (v: boolean) => {
    setCollapsed(v);
    setDrawer(false);
    localStorage.setItem(COLLAPSED_KEY, v ? "1" : "0");
  };

  const go = (path: string) => {
    navigate(path);
    setDrawer(false);
  };

  const activeProjectId =
    route.name === "project" ? route.projectId : route.name === "home" ? projects[0]?.id ?? null : null;
  const activeWorkspaceId = route.name === "workspace" ? route.workspaceId : null;
  const project = projects.find((p) => p.id === activeProjectId) ?? null;

  return (
    <SidebarContext.Provider value={{ open: () => setDrawer(true), collapsed }}>
      <WorkspaceActionsProvider>
        <div className="flex h-full">
          <Sidebar
            projects={projects}
            activeProjectId={activeProjectId}
            activeWorkspaceId={activeWorkspaceId}
            drawerOpen={drawer}
            collapsed={collapsed}
            onCloseDrawer={() => setDrawer(false)}
            onToggleCollapsed={() => setCollapsedPersist(!collapsed)}
            onNavigate={go}
            onNewProject={() => {
              setDrawer(false);
              setShowNewProject(true);
            }}
            onSearch={() => {
              setDrawer(false);
              setSwitcher(true);
            }}
          />
          <main className="flex min-w-0 flex-1 flex-col">
            {route.name === "task" ? (
              <TaskRoute key={route.taskId} taskId={route.taskId} projects={projects} />
            ) : route.name === "workspace" ? (
              <WorkspaceRoute key={route.workspaceId} workspaceId={route.workspaceId} />
            ) : project ? (
              <Board key={project.id} project={project} onProjectChanged={loadProjects} />
            ) : (
              <div className="relative flex flex-1 flex-col items-center justify-center gap-3 text-text-muted">
                <div className="absolute left-3 top-3">
                  <SidebarButton />
                </div>
                <div className="text-lg">{route.name === "project" && projects.length ? "Project not found" : "No projects yet"}</div>
                <button onClick={() => setShowNewProject(true)} className="btn-primary px-4">
                  + New project
                </button>
              </div>
            )}
          </main>
        </div>

        {showNewProject && (
          <NewProjectModal
            defaultAgent={projects[0]?.defaultAgentType}
            onClose={() => setShowNewProject(false)}
            onCreated={async (id) => {
              setShowNewProject(false);
              await loadProjects();
              navigate(`/projects/${id}`);
            }}
          />
        )}
        {switcher && <QuickSwitcher projects={projects} onClose={() => setSwitcher(false)} onNavigate={go} />}
        <Toasts />
      </WorkspaceActionsProvider>
    </SidebarContext.Provider>
  );
}

// /tasks/:id — loads the task and its project's columns (also on a page refresh).
function TaskRoute({ taskId, projects }: { taskId: string; projects: Project[] }) {
  const [task, setTask] = useState<Task | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getTask(taskId).then(
      async (t) => {
        const s = await api.listStages(t.projectId).catch(() => []);
        if (cancelled) return;
        setStages(s);
        setTask(t);
      },
      () => !cancelled && setError(true),
    );
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  if (error) return <RouteMessage>Task not found — it may have been deleted.</RouteMessage>;
  if (!task) return <RouteMessage>Loading task…</RouteMessage>;
  return (
    <TaskModal
      task={task}
      stages={stages}
      project={projects.find((p) => p.id === task.projectId) ?? null}
      onClose={() => navigate(`/projects/${task.projectId}`)}
    />
  );
}

// /workspaces/:id — the store has every active workspace with live status; archived ones (or
// one created a moment ago) are fetched by id.
function WorkspaceRoute({ workspaceId }: { workspaceId: string }) {
  const { workspaces, changes } = useStore();
  const fromStore = workspaces.find((w) => w.id === workspaceId) ?? null;
  const [fetched, setFetched] = useState<Workspace | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (fromStore) return;
    let cancelled = false;
    api.getWorkspace(workspaceId).then(
      (w) => !cancelled && setFetched(w),
      () => !cancelled && setError(true),
    );
    return () => {
      cancelled = true;
    };
  }, [workspaceId, !!fromStore, changes]);

  const workspace = fromStore ?? fetched;
  if (!workspace) return <RouteMessage>{error ? "Workspace not found — it may have been deleted." : "Loading workspace…"}</RouteMessage>;
  return <WorkspaceView workspace={workspace} />;
}

function RouteMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex flex-1 items-center justify-center text-text-muted">
      <div className="absolute left-3 top-3">
        <SidebarButton />
      </div>
      {children}
    </div>
  );
}
