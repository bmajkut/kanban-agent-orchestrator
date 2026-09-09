import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { navigate, usePath } from "./router.ts";
import type { Project, Stage, Task, Priority, Workspace } from "./types.ts";
import { TaskModal } from "./components/TaskModal.tsx";
import { WorkspaceView } from "./components/WorkspaceView.tsx";
import { ConfirmDialog } from "./components/ConfirmDialog.tsx";
import { DirectoryBrowser } from "./components/DirectoryBrowser.tsx";
import { AccordionSection } from "./components/AccordionSection.tsx";
import { WorkspaceActionsMenu } from "./components/WorkspaceActionsMenu.tsx";
import { useSidebarWidth } from "./useSidebarWidth.ts";
import { useAgentTypes } from "./useAgentTypes.ts";

const WS_STATUS_COLOR: Record<string, string> = {
  idle: "bg-status-idle",
  running: "bg-status-running",
  "waiting-for-input": "bg-status-waiting",
  exited: "bg-status-exited",
};

const PRIORITIES: { value: Priority; label: string; color: string }[] = [
  { value: "low", label: "Low", color: "bg-prio-low" },
  { value: "medium", label: "Medium", color: "bg-prio-medium" },
  { value: "high", label: "High", color: "bg-prio-high" },
  { value: "urgent", label: "Urgent", color: "bg-prio-urgent" },
];
const prioMeta = (p: Priority) => PRIORITIES.find((x) => x.value === p) || PRIORITIES[1];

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

export function App() {
  const route = parseRoute(usePath());
  const [projects, setProjects] = useState<Project[]>([]);
  const [showNewProject, setShowNewProject] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(false); // drawer on small screens
  const [projectsSectionOpen, setProjectsSectionOpen] = useState(true); // sidebar accordion
  const [workspacesSectionOpen, setWorkspacesSectionOpen] = useState(true); // sidebar accordion
  const [wsMenuFor, setWsMenuFor] = useState<string | null>(null); // workspace id whose "..." menu is open
  const [wsActionTarget, setWsActionTarget] = useState<Workspace | null>(null); // workspace targeted by archive/delete
  const [showWsArchive, setShowWsArchive] = useState(false);
  const [showWsDelete, setShowWsDelete] = useState(false);
  const [wsDeleteBranch, setWsDeleteBranch] = useState(false);
  const { width: sidebarWidth, startResize: startSidebarResize } = useSidebarWidth("agent-board:project-sidebar-width", 240);

  // Navigation + closing the drawer (on mobile, clicking a sidebar item should hide it).
  const navTo = (path: string) => {
    navigate(path);
    setSidebarOpen(false);
  };

  const loadProjects = async () => setProjects(await api.listProjects());

  useEffect(() => {
    loadProjects();
  }, []);

  // All active workspaces (across projects) — refreshed every 4s for runtime statuses.
  const loadWorkspaces = () =>
    api
      .listWorkspacesAll()
      .then((ws) => setWorkspaces(ws))
      .catch(() => setWorkspaces([]));

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .listWorkspacesAll()
        .then((ws) => !cancelled && setWorkspaces(ws))
        .catch(() => !cancelled && setWorkspaces([]));
    load();
    const t = setInterval(load, 4000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  const wsAct = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await loadWorkspaces();
    } catch {
      /* transient — the next 4s poll will reconcile the list either way */
    }
  };

  // Views derived from the URL: task hides the sidebar; home = first project (has no URL of its own).
  const viewingTask = route.name === "task";
  const activeProjectId =
    route.name === "project" ? route.projectId : route.name === "home" ? projects[0]?.id ?? null : null;
  const activeWorkspaceId = route.name === "workspace" ? route.workspaceId : null;
  const project = projects.find((p) => p.id === activeProjectId) || null;
  const liveWorkspace = activeWorkspaceId ? workspaces.find((w) => w.id === activeWorkspaceId) ?? null : null;

  return (
    <div className="flex h-full">
      {/* Project sidebar — hidden while viewing a task and its workspace.
          On small screens it's a collapsible drawer (fixed + translate), on md+ a static column. */}
      {!viewingTask && (
      <>
      {/* backdrop only on mobile, when the drawer is open */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-30 bg-black/50 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}
      <aside
        style={{ width: sidebarWidth }}
        className={`fixed inset-y-0 left-0 z-40 flex max-w-[90vw] flex-col overflow-y-auto border-r border-border bg-bg-elevated transition-transform duration-200 md:static md:z-auto md:translate-x-0 md:transition-none ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center gap-2.5 px-4 py-4">
          <button
            onClick={() => setSidebarOpen(false)}
            className="-ml-1 rounded-md p-1 text-text-muted hover:bg-bg-hover hover:text-text md:hidden"
            title="Close panel"
          >
            <CloseIcon />
          </button>
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-accent-hover text-sm font-bold text-white">
            ab
          </div>
          <span className="font-semibold tracking-tight">agent-board</span>
        </div>

        <AccordionSection title="Projects" open={projectsSectionOpen} onToggle={() => setProjectsSectionOpen((v) => !v)}>
          <div className="px-2 pb-2">
            <button
              onClick={() => setShowNewProject(true)}
              className="mb-1 w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
            >
              + New project
            </button>
            {projects.map((p) => {
              const active = activeProjectId === p.id && route.name !== "workspace";
              return (
              <button
                key={p.id}
                onClick={() => navTo(`/projects/${p.id}`)}
                className={`group relative mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  active ? "bg-bg-hover text-text" : "text-text-muted hover:bg-bg-panel hover:text-text"
                }`}
              >
                {active && <span className="absolute left-0 top-1.5 h-[calc(100%-12px)] w-0.5 rounded-full bg-accent" />}
                <span className={`h-1.5 w-1.5 rounded-full ${p.available === false ? "bg-status-exited" : "bg-status-running"}`} />
                <span className="truncate">{p.name}</span>
              </button>
              );
            })}
            {projects.length === 0 && <p className="px-3 py-3 text-sm text-text-muted">No projects.</p>}
          </div>
        </AccordionSection>

        <AccordionSection
          title={`Workspaces (${workspaces.length})`}
          open={workspacesSectionOpen}
          onToggle={() => setWorkspacesSectionOpen((v) => !v)}
        >
          <div className="px-2 pb-2">
            {workspaces.map((w) => (
              <div key={w.id} className="group relative mb-0.5">
                <button
                  onClick={() => navTo(`/workspaces/${w.id}`)}
                  className={`flex w-full flex-col gap-0.5 rounded-lg py-2 pl-3 pr-8 text-left text-sm transition-colors ${
                    activeWorkspaceId === w.id ? "bg-bg-hover text-text" : "text-text-muted hover:bg-bg-panel hover:text-text"
                  }`}
                >
                  {activeWorkspaceId === w.id && <span className="absolute left-0 top-1.5 h-[calc(100%-12px)] w-0.5 rounded-full bg-accent" />}
                  <div className="flex items-center gap-2.5">
                    <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${WS_STATUS_COLOR[w.runtimeStatus] ?? "bg-status-idle"}`} />
                    <span className="truncate">{w.name}</span>
                  </div>
                  <span className="truncate pl-4 text-[11px] text-text-faint">
                    {w.projectName && <span className="text-accent/70">{w.projectName}</span>}
                    {w.projectName && " · "}
                    <span className="font-mono">{w.branch}</span>
                  </span>
                </button>
                <WorkspaceActionsMenu
                  workspace={w}
                  open={wsMenuFor === w.id}
                  onToggle={() => setWsMenuFor((cur) => (cur === w.id ? null : w.id))}
                  onArchive={() => { setWsActionTarget(w); setShowWsArchive(true); setWsMenuFor(null); }}
                  onResume={() => { setWsMenuFor(null); wsAct(() => api.resumeWorkspace(w.id)); }}
                  onDelete={() => { setWsActionTarget(w); setWsDeleteBranch(false); setShowWsDelete(true); setWsMenuFor(null); }}
                />
              </div>
            ))}
            {workspaces.length === 0 && <p className="px-3 py-3 text-sm text-text-muted">No active workspaces.</p>}
          </div>
        </AccordionSection>
      </aside>

      {/* sidebar resize handle — on md+ the aside is a normal flex column, so this sits as a
          plain flex sibling right on the border between it and the board; no manual positioning needed. */}
      <div
        onMouseDown={startSidebarResize}
        title="Drag to resize"
        className="hidden w-1.5 flex-shrink-0 cursor-col-resize md:block"
      >
        <div className="mx-auto h-full w-px bg-transparent transition-colors hover:bg-accent/50" />
      </div>
      </>
      )}

      {/* Board */}
      <main className="flex min-w-0 flex-1 flex-col">
        {route.name === "task" ? (
          <TaskRoute key={route.taskId} taskId={route.taskId} />
        ) : route.name === "workspace" ? (
          <WorkspaceRoute
            key={route.workspaceId}
            workspaceId={route.workspaceId}
            live={liveWorkspace}
            onOpenSidebar={() => setSidebarOpen(true)}
          />
        ) : project ? (
          <Board key={project.id} project={project} onProjectChanged={loadProjects} onOpenSidebar={() => setSidebarOpen(true)} />

        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-text-muted">
            <button
              onClick={() => setSidebarOpen(true)}
              className="absolute left-3 top-3 rounded-md border border-border p-2 text-text-muted hover:bg-bg-hover hover:text-text md:hidden"
              title="Show panel"
            >
              <MenuIcon />
            </button>
            <div className="text-lg">No active project</div>
            <button onClick={() => setShowNewProject(true)} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover">
              + New project
            </button>
          </div>
        )}
      </main>

      {showNewProject && (
        <NewProjectModal
          onClose={() => setShowNewProject(false)}
          onCreated={async (id) => {
            setShowNewProject(false);
            await loadProjects();
            navigate(`/projects/${id}`);
          }}
        />
      )}

      {showWsArchive && wsActionTarget && (
        <ConfirmDialog
          title={`Archive workspace "${wsActionTarget.name}"?`}
          body={
            <>
              The worktree will be removed from disk (freeing up space), but the agent conversation history will be kept. You can <b>Resume</b> at any time — the worktree will be recreated on the same branch and the session reattached.
            </>
          }
          confirmLabel="Archive"
          onCancel={() => setShowWsArchive(false)}
          onConfirm={async () => {
            await wsAct(() => api.archiveWorkspace(wsActionTarget.id));
            setShowWsArchive(false);
          }}
        />
      )}
      {showWsDelete && wsActionTarget && (
        <ConfirmDialog
          danger
          title={`Delete workspace "${wsActionTarget.name}"?`}
          body={
            <>
              The worktree will be removed from disk, and the agent conversation history (terminal logs + Claude session) will be deleted. This action cannot be undone.
            </>
          }
          confirmLabel="Delete workspace"
          onCancel={() => setShowWsDelete(false)}
          onConfirm={async () => {
            await wsAct(() => api.deleteWorkspace(wsActionTarget.id, wsDeleteBranch));
            setShowWsDelete(false);
          }}
        >
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
            <input type="checkbox" checked={wsDeleteBranch} onChange={(e) => setWsDeleteBranch(e.target.checked)} className="h-4 w-4 accent-status-exited" />
            <span>
              Also delete branch <span className="font-mono text-text">{wsActionTarget.branch}</span>
            </span>
          </label>
        </ConfirmDialog>
      )}
    </div>
  );
}

// Task view under its own URL (/tasks/:id) — loads the task + project stages on refresh.
function TaskRoute({ taskId }: { taskId: string }) {
  const [task, setTask] = useState<Task | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setTask(null);
    setError(null);
    api
      .getTask(taskId)
      .then(async (t) => {
        if (cancelled) return;
        setTask(t);
        setStages(await api.listStages(t.projectId));
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  if (error) return <RouteMessage>Task not found (it may have been deleted).</RouteMessage>;
  if (!task) return <RouteMessage>Loading task…</RouteMessage>;
  return <TaskModal task={task} stages={stages} onClose={() => navigate(`/projects/${task.projectId}`)} />;
}

// Workspace view under its own URL (/workspaces/:id). Prefers the object from the global list
// (live statuses every 4s); when it's not there yet (e.g. a fresh page load) — fetches it by ID.
function WorkspaceRoute({
  workspaceId,
  live,
  onOpenSidebar,
}: {
  workspaceId: string;
  live: Workspace | null;
  onOpenSidebar: () => void;
}) {
  const [fetched, setFetched] = useState<Workspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasLive = !!live;

  useEffect(() => {
    if (hasLive) return;
    let cancelled = false;
    api
      .getWorkspace(workspaceId)
      .then((w) => !cancelled && setFetched(w))
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, hasLive]);

  const workspace = live ?? fetched;
  if (!workspace) return <RouteMessage>{error ? "Workspace not found." : "Loading workspace…"}</RouteMessage>;
  return <WorkspaceView workspace={workspace} onOpenSidebar={onOpenSidebar} />;
}

function RouteMessage({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center text-text-muted">{children}</div>;
}

function Board({
  project,
  onProjectChanged,
  onOpenSidebar,
}: {
  project: Project;
  onProjectChanged: () => void;
  onOpenSidebar: () => void;
}) {
  const [stages, setStages] = useState<Stage[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [dragTask, setDragTask] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [newTaskStage, setNewTaskStage] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const load = async () => {
    const s = await api.listStages(project.id);
    setStages(s);
    setTasks(await api.listTasks(project.id));
    return s;
  };
  useEffect(() => {
    load();
  }, [project.id]);

  const moveTask = async (taskId: string, stageId: string) => {
    setTasks((ts) => ts.map((t) => (t.id === taskId ? { ...t, stageId } : t)));
    await api.updateTask(taskId, { stageId });
    load();
  };

  const openNewTask = async () => {
    const s = stages.length ? stages : await load();
    setNewTaskStage(s[0]?.id ?? null);
  };

  return (
    <>
      <header className="flex items-center gap-2 border-b border-border bg-bg-elevated/60 px-3 py-3 sm:gap-3 sm:px-5">
        <button
          onClick={onOpenSidebar}
          title="Show panel"
          className="-ml-1 rounded-md p-1.5 text-text-muted transition-colors hover:bg-bg-hover hover:text-text md:hidden"
        >
          <MenuIcon />
        </button>
        <h1 className="truncate text-base font-semibold tracking-tight">{project.name}</h1>
        <button
          onClick={() => setShowSettings(true)}
          title="Project settings"
          className="flex-shrink-0 rounded-md p-1.5 text-text-faint transition-colors hover:bg-bg-hover hover:text-text"
        >
          <GearIcon />
        </button>
        <span className="ml-1 hidden truncate font-mono text-xs text-text-faint lg:inline">{project.repoPath}</span>
        <span className="hidden flex-shrink-0 rounded-md bg-bg-panel px-2 py-0.5 font-mono text-xs text-text-muted sm:inline">{project.defaultBranch}</span>
        {project.available === false && (
          <span className="flex-shrink-0 rounded-md bg-status-exited/20 px-2 py-0.5 text-xs text-status-exited">repo unavailable</span>
        )}
        <button
          onClick={openNewTask}
          className="ml-auto flex-shrink-0 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-accent-hover sm:px-3.5"
        >
          + New task
        </button>
      </header>

      <div className="flex flex-1 gap-3 overflow-x-auto p-4">
        {stages.map((stage) => {
          const colTasks = tasks.filter((t) => t.stageId === stage.id).sort((a, b) => a.position - b.position);
          return (
            <div
              key={stage.id}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(stage.id);
              }}
              onDragLeave={() => setDragOver((s) => (s === stage.id ? null : s))}
              onDrop={() => {
                if (dragTask) moveTask(dragTask, stage.id);
                setDragTask(null);
                setDragOver(null);
              }}
              className={`flex min-w-72 flex-1 flex-col rounded-xl border bg-bg-elevated transition-colors ${
                dragOver === stage.id ? "border-accent ring-1 ring-accent/40" : "border-border"
              }`}
            >
              <div className="flex items-center justify-between px-3 pb-1.5 pt-2.5">
                <span className="text-sm font-semibold text-text">{stage.name}</span>
                <span className="rounded-md bg-bg-panel px-1.5 py-0.5 text-xs text-text-faint">{colTasks.length}</span>
              </div>
              <button
                onClick={() => setNewTaskStage(stage.id)}
                className="mx-2 mb-2 rounded-lg border border-dashed border-border px-2 py-1.5 text-left text-sm text-text-faint transition-colors hover:border-border-strong hover:bg-bg-hover hover:text-text"
              >
                + Task
              </button>
              <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                {colTasks.map((t) => {
                  const pm = prioMeta(t.priority);
                  return (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={() => setDragTask(t.id)}
                      onClick={() => navigate(`/tasks/${t.id}`)}
                      className="group cursor-pointer overflow-hidden rounded-lg border border-border bg-bg-panel transition-all hover:border-border-strong hover:bg-bg-hover"
                    >
                      <div className="flex">
                        <span className={`w-1 flex-shrink-0 ${pm.color}`} />
                        <div className="min-w-0 flex-1 p-3">
                          <div className="text-sm leading-snug">{t.title}</div>
                          {t.description && <div className="mt-1 line-clamp-2 text-xs text-text-muted">{t.description}</div>}
                          <div className="mt-2 flex items-center gap-1.5">
                            <span className={`h-1.5 w-1.5 rounded-full ${pm.color}`} />
                            <span className="text-xs text-text-faint">{pm.label}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {newTaskStage && (
        <NewTaskModal
          stages={stages}
          defaultStageId={newTaskStage}
          onClose={() => setNewTaskStage(null)}
          onCreate={async (input) => {
            await api.createTask(project.id, input);
            setNewTaskStage(null);
            load();
          }}
        />
      )}

      {showSettings && (
        <ProjectSettingsModal
          project={project}
          onClose={() => setShowSettings(false)}
          onChanged={() => {
            setShowSettings(false);
            onProjectChanged();
          }}
        />
      )}
    </>
  );
}

function NewTaskModal({
  stages,
  defaultStageId,
  onClose,
  onCreate,
}: {
  stages: Stage[];
  defaultStageId: string;
  onClose: () => void;
  onCreate: (input: { title: string; description: string; stageId: string; priority: Priority }) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [stageId, setStageId] = useState(defaultStageId);
  const [priority, setPriority] = useState<Priority>("medium");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate({ title: title.trim(), description: description.trim(), stageId, priority });
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} title="New task">
      {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}
      <Field label="Title">
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} className="input" placeholder="e.g. Add OAuth login" />
      </Field>
      <Field label="Description">
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={6}
          className="input resize-y font-mono"
          placeholder="The description becomes the agent's first prompt when the workspace starts…"
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Status (column)" hint="Which kanban column it starts in.">
          <select value={stageId} onChange={(e) => setStageId(e.target.value)} className="input">
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)} className="input">
            {PRIORITIES.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <p className="mb-4 mt-1 text-xs text-text-faint">
        💡 The description will be sent as the first prompt to Claude Code when a new workspace session starts.
      </p>
      <ModalActions onClose={onClose} onSubmit={submit} disabled={busy || !title.trim()} label={busy ? "Creating…" : "Create task"} />
    </Modal>
  );
}

function ProjectSettingsModal({
  project,
  onClose,
  onChanged,
}: {
  project: Project;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [name, setName] = useState(project.name);
  const [defaultBranch, setDefaultBranch] = useState(project.defaultBranch);
  const [defaultAgentType, setDefaultAgentType] = useState(project.defaultAgentType);
  const agentTypes = useAgentTypes();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.updateProject(project.id, { name: name.trim(), defaultBranch: defaultBranch.trim(), defaultAgentType });
      onChanged();
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  const remove = async () => {
    setError(null);
    try {
      await api.deleteProject(project.id);
      onChanged();
    } catch (e: any) {
      setConfirmDelete(false);
      setError(e.message);
    }
  };

  return (
    <>
    <Modal onClose={onClose} title="Project settings">
      {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}
      <Field label="Name" hint="Just a label — shown in the sidebar and on the board.">
        <input value={name} onChange={(e) => setName(e.target.value)} className="input" />
      </Field>
      <Field label="Repo directory" hint="Fixed at creation time — create a new project to point at a different repo.">
        <input value={project.repoPath} disabled className="input cursor-not-allowed font-mono opacity-60" />
      </Field>
      <Field label="Base branch" hint="Default branch new workspaces in this project branch off from.">
        <input value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} className="input font-mono" />
      </Field>
      <Field label="Default agent" hint="Starting choice for new workspaces in this project — changeable per workspace too.">
        <select value={defaultAgentType} onChange={(e) => setDefaultAgentType(e.target.value)} className="input">
          {(agentTypes.length ? agentTypes : [{ id: defaultAgentType, label: defaultAgentType, supportsResume: false }]).map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="mt-2 flex items-center justify-between">
        <button
          onClick={() => setConfirmDelete(true)}
          disabled={busy}
          className="rounded-lg border border-status-exited/40 px-3 py-2 text-sm text-status-exited transition-colors hover:bg-status-exited/10 disabled:opacity-50"
        >
          Delete project
        </button>
        <div className="flex gap-2">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover">
            Cancel
          </button>
          <button
            onClick={save}
            disabled={busy || !name.trim()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            Save
          </button>
        </div>
      </div>
    </Modal>
    {confirmDelete && (
      <ConfirmDialog
        danger
        title={`Delete project "${project.name}"?`}
        body={
          <>
            The worktrees of every workspace in this project will be removed from disk, and its tasks will be deleted. This action cannot be undone.
          </>
        }
        confirmLabel="Delete project"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={remove}
      />
    )}
    </>
  );
}

function isRepoUrl(input: string): boolean {
  const s = input.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^[\w.-]+@[\w.-]+:/.test(s);
}

function NewProjectModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [defaultAgentType, setDefaultAgentType] = useState("claude");
  const agentTypes = useAgentTypes();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("Creating…");
  const [showBrowser, setShowBrowser] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      let path = repoPath.trim();
      let branch = defaultBranch;
      if (isRepoUrl(path)) {
        // A git URL → clone it; the clone's actual checked-out branch wins over the "main" default.
        setBusyLabel("Cloning…");
        const cloned = await api.cloneRepo({ url: path, name });
        path = cloned.repoPath;
        branch = cloned.defaultBranch;
      } else if (!path) {
        // No path given → create a fresh repo for this project automatically.
        path = (await api.initRepo({ name, defaultBranch })).repoPath;
      } else {
        // Local path given but not (yet) a git repo → initialize one there first.
        const info = await api.browse(path);
        if (!info.isGitRepo) await api.initRepo({ path, defaultBranch });
      }
      const p = await api.createProject({ name, repoPath: path, defaultBranch: branch, defaultAgentType });
      onCreated(p.id);
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <>
    <Modal onClose={onClose} title="New project">
      {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}
      <Field label="Name" hint="Just a label — shown in the sidebar and on the board." required>
        <input value={name} onChange={(e) => setName(e.target.value)} className="input" placeholder="My project" />
      </Field>
      <Field
        label="Repo path or URL"
        hint="Local path to an existing repo, a git URL to clone (https:// or git@…), or leave empty to create a new repo automatically."
      >
        <div className="mt-1 flex gap-2">
          <input
            value={repoPath}
            onChange={(e) => setRepoPath(e.target.value)}
            className="input mt-0 font-mono"
            placeholder="leave empty, or paste a path / git URL"
          />
          <button
            type="button"
            onClick={() => setShowBrowser(true)}
            className="mt-0 flex-shrink-0 rounded-lg border border-border px-3 py-2 text-sm text-text-muted hover:bg-bg-hover hover:text-text"
          >
            Browse…
          </button>
        </div>
      </Field>
      <Field
        label="Base branch"
        hint={isRepoUrl(repoPath) ? "Ignored when cloning — the repo's own default branch is used instead." : "Branch new workspaces will branch off from by default."}
        required={!isRepoUrl(repoPath)}
      >
        <input
          value={defaultBranch}
          onChange={(e) => setDefaultBranch(e.target.value)}
          disabled={isRepoUrl(repoPath)}
          className="input font-mono disabled:cursor-not-allowed disabled:opacity-50"
        />
      </Field>
      <Field label="Default agent" hint="Starting choice for new workspaces in this project — changeable per workspace too." required>
        <select value={defaultAgentType} onChange={(e) => setDefaultAgentType(e.target.value)} className="input">
          {(agentTypes.length ? agentTypes : [{ id: "claude", label: "Claude Code", supportsResume: true }]).map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </Field>
      <ModalActions
        onClose={onClose}
        onSubmit={submit}
        disabled={busy || !name.trim() || (!isRepoUrl(repoPath) && !defaultBranch.trim())}
        label={busy ? busyLabel : "Create"}
      />
    </Modal>
    {showBrowser && (
      <DirectoryBrowser
        initialPath={repoPath || undefined}
        onClose={() => setShowBrowser(false)}
        onSelect={(p) => {
          setRepoPath(p);
          setShowBrowser(false);
        }}
      />
    )}
    </>
  );
}

/* ---------------- shared UI bits ---------------- */

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl border border-border bg-bg-elevated p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-base font-semibold tracking-tight">{title}</h2>
        {children}
      </div>
    </div>
  );
}

function Field({ label, hint, required, children }: { label: string; hint?: string; required?: boolean; children: React.ReactNode }) {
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

function ModalActions({ onClose, onSubmit, disabled, label }: { onClose: () => void; onSubmit: () => void; disabled: boolean; label: string }) {
  return (
    <div className="mt-1 flex justify-end gap-2">
      <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover">
        Cancel
      </button>
      <button onClick={onSubmit} disabled={disabled} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50">
        {label}
      </button>
    </div>
  );
}

function MenuIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}
