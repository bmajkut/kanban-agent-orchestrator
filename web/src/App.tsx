import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { needsAttention, startNotifier, useSeen } from "./attention.ts";
import { navigate, usePath } from "./router.ts";
import { refreshWorkspaces, startStore, useStore } from "./store.ts";
import type { Project, Workspace } from "./types.ts";
import { TopBar, type TopView } from "./components/TopBar.tsx";
import { Board } from "./components/Board.tsx";
import { TaskScreen } from "./components/TaskScreen.tsx";
import { LayoutSwitch, Monitor, useMonitorLayout } from "./components/Monitor.tsx";
import { NewProjectModal, ProjectSettingsModal } from "./components/ProjectModals.tsx";
import { CleanupModal } from "./components/CleanupModal.tsx";
import { QuickSwitcher } from "./components/QuickSwitcher.tsx";
import { WorkspaceActionsProvider } from "./components/WorkspaceActions.tsx";
import { WorkspaceActionsMenu } from "./components/WorkspaceActionsMenu.tsx";
import { TeamView } from "./team/Decision.tsx";
import { teamApi, type Overview } from "./team/teamApi.ts";
import { Toasts } from "./ui.tsx";

const LAST_PROJECT_KEY = "agent-board:last-project";

type Route =
  | { name: "home" }
  | { name: "project"; projectId: string }
  | { name: "task"; taskId: string; full: boolean }
  | { name: "workspace"; workspaceId: string; tab: "terminal" | "diff" }
  | { name: "monitor" }
  | { name: "team" };

// URLs: /projects/:id (board) · /tasks/:id (board + task panel) · /tasks/:id/full (full-screen
// task, no workspace yet) · /workspaces/:id[/diff] (full-screen task on that workspace) · /monitor · /team.
function parseRoute(path: string): Route {
  const seg = path.split("/").filter(Boolean);
  if (seg[0] === "projects" && seg[1]) return { name: "project", projectId: seg[1] };
  if (seg[0] === "tasks" && seg[1]) return { name: "task", taskId: seg[1], full: seg[2] === "full" };
  if (seg[0] === "workspaces" && seg[1]) return { name: "workspace", workspaceId: seg[1], tab: seg[2] === "diff" ? "diff" : "terminal" };
  if (seg[0] === "monitor") return { name: "monitor" };
  if (seg[0] === "team") return { name: "team" };
  return { name: "home" };
}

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
  // All active workspaces (across projects) with live statuses, pushed by the server.
  const { workspaces, changes } = useStore();
  const seen = useSeen();
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [modal, setModal] = useState<"new-project" | "clone-project" | "settings" | "cleanup" | null>(null);
  const [switcher, setSwitcher] = useState(false);
  const [search, setSearch] = useState("");
  const [newTaskRequested, setNewTaskRequested] = useState(false);
  const [boardRefresh, setBoardRefresh] = useState(0);
  const { layout, setLayout } = useMonitorLayout();

  const loadProjects = async () => {
    const list = await api.listProjects();
    setProjects(list);
    setProjectsLoaded(true);
    return list;
  };
  useEffect(() => {
    startStore();
    startNotifier();
    loadProjects().catch(() => setProjectsLoaded(true));
  }, []);
  // Projects can also be added or renamed outside this tab (MCP).
  useEffect(() => {
    if (changes) loadProjects().catch(() => {});
  }, [changes]);

  // Monitor tiles mirror each session's PTY size, which changes without an event — keep it fresh there.
  useEffect(() => {
    if (route.name !== "monitor") return;
    const t = setInterval(refreshWorkspaces, 4000);
    return () => clearInterval(t);
  }, [route.name]);

  // Agent team state across projects (waiting decisions, running agents).
  const [overview, setOverview] = useState<Overview | null>(null);
  const loadOverview = () => teamApi.overview().then(setOverview).catch(() => {});
  useEffect(() => {
    loadOverview();
    const t = setInterval(loadOverview, 4000);
    return () => clearInterval(t);
  }, []);

  // Ctrl/Cmd+K: jump anywhere. Capture phase — the terminal would otherwise swallow the shortcut.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopPropagation();
        setSwitcher((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const waiting = workspaces.filter((w) => needsAttention(w, seen)).length;
  useEffect(() => {
    document.title = waiting ? `(${waiting}) agent-board` : "agent-board";
    const icon = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (icon) icon.href = favicon(waiting > 0);
  }, [waiting]);

  // The workspace behind /workspaces/:id — from the live list, or fetched (archived / fresh load).
  const routeWsId = route.name === "workspace" ? route.workspaceId : null;
  const liveWs = routeWsId ? workspaces.find((w) => w.id === routeWsId) ?? null : null;
  const [fetchedWs, setFetchedWs] = useState<{ id: string; ws: Workspace | null } | null>(null);
  useEffect(() => {
    if (!routeWsId || liveWs || fetchedWs?.id === routeWsId) return;
    api
      .getWorkspace(routeWsId)
      .then((ws) => setFetchedWs({ id: routeWsId, ws }))
      .catch(() => setFetchedWs({ id: routeWsId, ws: null }));
  }, [routeWsId, !!liveWs]);
  const routeWs = liveWs ?? (fetchedWs?.id === routeWsId ? fetchedWs.ws : null);
  const wsMissing = !!routeWsId && !liveWs && fetchedWs?.id === routeWsId && !fetchedWs.ws;

  // Task id behind the route → its project (so the top bar and the board behind the panel match).
  const routeTaskId = route.name === "task" ? route.taskId : routeWs?.taskId ?? null;
  const [taskProject, setTaskProject] = useState<{ taskId: string; projectId: string } | null>(null);
  useEffect(() => {
    if (!routeTaskId || taskProject?.taskId === routeTaskId) return;
    api
      .getTask(routeTaskId)
      .then((t) => setTaskProject({ taskId: t.id, projectId: t.projectId }))
      .catch(() => {});
  }, [routeTaskId]);

  const lastProjectId = localStorage.getItem(LAST_PROJECT_KEY);
  const activeProjectId =
    route.name === "project"
      ? route.projectId
      : routeTaskId && taskProject?.taskId === routeTaskId
        ? taskProject.projectId
        : route.name === "home" || route.name === "monitor" || route.name === "team"
          ? (projects.find((p) => p.id === lastProjectId) ?? projects[0])?.id ?? null
          : null;
  const project = projects.find((p) => p.id === activeProjectId) || null;
  useEffect(() => {
    if (project) localStorage.setItem(LAST_PROJECT_KEY, project.id);
  }, [project?.id]);

  const view: TopView = route.name === "monitor" ? "monitor" : route.name === "team" ? "team" : route.name === "workspace" || route.name === "task" ? "task" : "board";
  const toBoard = () => navigate(project ? `/projects/${project.id}` : "/");
  const openWorkspace = (w: Workspace) => navigate(`/workspaces/${w.id}`);
  const refreshBoard = () => {
    setBoardRefresh((n) => n + 1);
    refreshWorkspaces();
  };

  // Old /tasks/:id/full links → the task page (it lists the workspaces).
  useEffect(() => {
    if (route.name === "task" && route.full) navigate(`/tasks/${route.taskId}`, { replace: true });
  }, [route.name === "task" && route.full]);

  const newTask = () => {
    if (view !== "board") toBoard();
    setNewTaskRequested(true);
  };

  let body: React.ReactNode;
  if (route.name === "monitor") {
    body = <Monitor workspaces={workspaces} layout={layout} onOpenWorkspace={openWorkspace} />;
  } else if (route.name === "team") {
    body = <TeamView o={overview} reload={loadOverview} />;
  } else if (route.name === "workspace") {
    body = wsMissing ? (
      <Message>Workspace not found.</Message>
    ) : !routeWs ? (
      <Message>Loading workspace…</Message>
    ) : (
      <TaskScreen
        key={routeWs.taskId}
        taskId={routeWs.taskId}
        workspaceId={routeWs.id}
        tab={route.tab}
        project={project}
        onBoard={toBoard}
        onSelectWorkspace={(id, opts) => navigate(`/workspaces/${id}${route.tab === "diff" ? "/diff" : ""}`, opts)}
        onTab={(tab) => navigate(`/workspaces/${routeWs.id}${tab === "diff" ? "/diff" : ""}`, { replace: true })}
        onTaskChanged={refreshBoard}
      />
    );
  } else if (route.name === "task") {
    body = (
      <TaskScreen
        key={route.taskId}
        taskId={route.taskId}
        workspaceId={null}
        tab="terminal"
        project={project}
        onBoard={toBoard}
        onSelectWorkspace={(id, opts) => navigate(`/workspaces/${id}`, opts)}
        onTab={() => {}}
        onTaskChanged={refreshBoard}
      />
    );
  } else if (project) {
    body = (
      <Board
        key={project.id}
        project={project}
        search={search}
        workspaces={workspaces}
        newTaskRequested={newTaskRequested}
        onNewTaskHandled={() => setNewTaskRequested(false)}
        refreshKey={boardRefresh}
        onOpenTask={(id) => navigate(`/tasks/${id}`)}
      />
    );
  } else if (!projectsLoaded) {
    body = <Message>Loading…</Message>;
  } else {
    body = (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-text-muted">
        <div className="text-lg">{projects.length ? "Project not found" : "No projects yet"}</div>
        <div className="flex gap-2">
          <button onClick={() => setModal("new-project")} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover">
            + New project
          </button>
          <button onClick={() => setModal("clone-project")} className="rounded-lg border border-border-strong px-4 py-2 text-sm text-text hover:bg-bg-hover">
            Clone from git URL
          </button>
        </div>
      </div>
    );
  }

  return (
    <WorkspaceActionsProvider>
      <div className="flex h-full flex-col">
        <TopBar
          projects={projects}
          project={project}
          view={view}
          workspaces={workspaces}
          search={search}
          onSearch={setSearch}
          onSelectProject={(id) => navigate(`/projects/${id}`)}
          onNewProject={() => setModal("new-project")}
          onCloneProject={() => setModal("clone-project")}
          onProjectSettings={() => setModal("settings")}
          onCleanup={() => setModal("cleanup")}
          onBoard={toBoard}
          onMonitor={() => navigate("/monitor")}
          onTeam={() => navigate("/team")}
          waitingForMe={overview?.waiting.length ?? 0}
          onNewTask={newTask}
          onOpenWorkspace={openWorkspace}
          renderWorkspaceMenu={(w) => <WorkspaceActionsMenu workspace={w} />}
          extra={
            route.name === "monitor" ? (
              // windows stack vertically on phones, so the layout choice only matters from md up
              <div className="hidden md:block">
                <LayoutSwitch layout={layout} onChange={setLayout} />
              </div>
            ) : undefined
          }
        />
        <main className="flex min-h-0 flex-1 flex-col">{body}</main>
      </div>

      {(modal === "new-project" || modal === "clone-project") && (
        <NewProjectModal
          clone={modal === "clone-project"}
          defaultAgent={project?.defaultAgentType}
          onClose={() => setModal(null)}
          onCreated={async (id) => {
            setModal(null);
            await loadProjects();
            navigate(`/projects/${id}`);
          }}
        />
      )}
      {modal === "settings" && project && (
        <ProjectSettingsModal
          project={project}
          onClose={() => setModal(null)}
          onChanged={async () => {
            setModal(null);
            await loadProjects();
            refreshBoard();
          }}
          onDeleted={async () => {
            setModal(null);
            await loadProjects();
            navigate("/");
          }}
        />
      )}
      {modal === "cleanup" && project && <CleanupModal project={project} onClose={() => setModal(null)} />}
      {switcher && <QuickSwitcher projects={projects} onClose={() => setSwitcher(false)} onNavigate={navigate} />}
      <Toasts />
    </WorkspaceActionsProvider>
  );
}

function Message({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center text-text-muted">{children}</div>;
}
