import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { navigate, usePath } from "./router.ts";
import type { Project, Workspace } from "./types.ts";
import { TopBar, type TopView } from "./components/TopBar.tsx";
import { Board } from "./components/Board.tsx";
import { TaskScreen } from "./components/TaskScreen.tsx";
import { LayoutSwitch, Monitor, useMonitorLayout } from "./components/Monitor.tsx";
import { NewProjectModal, ProjectSettingsModal } from "./components/ProjectModals.tsx";
import { TeamView } from "./team/Decision.tsx";
import { teamApi, type Overview } from "./team/teamApi.ts";
import { useWorkspaceActions } from "./components/WorkspaceActions.tsx";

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

export function App() {
  const route = parseRoute(usePath());
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [modal, setModal] = useState<"new-project" | "clone-project" | "settings" | null>(null);
  const [search, setSearch] = useState("");
  const [newTaskRequested, setNewTaskRequested] = useState(false);
  const [boardRefresh, setBoardRefresh] = useState(0);
  const { layout, setLayout } = useMonitorLayout();

  const loadProjects = async () => {
    setProjects(await api.listProjects());
    setProjectsLoaded(true);
  };
  useEffect(() => {
    loadProjects().catch(() => setProjectsLoaded(true));
  }, []);

  // All active workspaces (across projects) — refreshed every 4s for runtime statuses.
  const loadWorkspaces = () =>
    api
      .listWorkspacesAll()
      .then(setWorkspaces)
      .catch(() => setWorkspaces([]));
  useEffect(() => {
    loadWorkspaces();
    const t = setInterval(loadWorkspaces, 4000);
    return () => clearInterval(t);
  }, []);
  // Agent team state across projects (waiting decisions, running agents).
  const [overview, setOverview] = useState<Overview | null>(null);
  const loadOverview = () => teamApi.overview().then(setOverview).catch(() => {});
  useEffect(() => {
    loadOverview();
    const t = setInterval(loadOverview, 4000);
    return () => clearInterval(t);
  }, []);
  const wsActions = useWorkspaceActions({ onChanged: loadWorkspaces });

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
    loadWorkspaces();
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
        onBoard={toBoard}
        onMonitor={() => navigate("/monitor")}
        onTeam={() => navigate("/team")}
        waitingForMe={overview?.waiting.length ?? 0}
        onNewTask={newTask}
        onOpenWorkspace={openWorkspace}
        renderWorkspaceMenu={(w) => wsActions.renderMenu(w)}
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

      {(modal === "new-project" || modal === "clone-project") && (
        <NewProjectModal
          clone={modal === "clone-project"}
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
            const list = await api.listProjects();
            setProjects(list);
            if (!list.some((p) => p.id === project.id)) navigate("/"); // project was deleted
            else refreshBoard();
          }}
        />
      )}
      {wsActions.dialogs}
    </div>
  );
}

function Message({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center text-text-muted">{children}</div>;
}
