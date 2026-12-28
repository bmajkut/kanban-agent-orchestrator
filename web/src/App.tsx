import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { navigate, usePath } from "./router.ts";
import type { Project, Stage, Task, Priority, Workspace } from "./types.ts";
import { SORT_OPTIONS, DEFAULT_SORT, sortTasks, useColumnSorts, type ColumnSort, type SortKey } from "./taskSort.ts";
import { TaskModal } from "./components/TaskModal.tsx";
import { WorkspaceView } from "./components/WorkspaceView.tsx";
import { ConfirmDialog } from "./components/ConfirmDialog.tsx";

const WS_STATUS_COLOR: Record<string, string> = {
  idle: "bg-status-idle",
  running: "bg-status-running",
  "waiting-for-input": "bg-status-waiting",
  exited: "bg-status-exited",
};

const PRIORITIES: { value: Priority; label: string; color: string }[] = [
  { value: "low", label: "Niski", color: "bg-prio-low" },
  { value: "medium", label: "Średni", color: "bg-prio-medium" },
  { value: "high", label: "Wysoki", color: "bg-prio-high" },
  { value: "urgent", label: "Pilny", color: "bg-prio-urgent" },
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
  const [sidebarOpen, setSidebarOpen] = useState(false); // drawer na małych ekranach

  // Nawigacja + zamknięcie drawera (na mobile klik w sidebarze ma go schować).
  const navTo = (path: string) => {
    navigate(path);
    setSidebarOpen(false);
  };

  const loadProjects = async () => setProjects(await api.listProjects());

  useEffect(() => {
    loadProjects();
  }, []);

  // Wszystkie aktywne workspace'y (ponad projektami) — odświeżane co 4 s dla statusów runtime.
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

  // Widoki wyprowadzone z URL-a: task chowa sidebar; home = pierwszy projekt (bez własnego URL-a).
  const viewingTask = route.name === "task";
  const activeProjectId =
    route.name === "project" ? route.projectId : route.name === "home" ? projects[0]?.id ?? null : null;
  const activeWorkspaceId = route.name === "workspace" ? route.workspaceId : null;
  const project = projects.find((p) => p.id === activeProjectId) || null;
  const liveWorkspace = activeWorkspaceId ? workspaces.find((w) => w.id === activeWorkspaceId) ?? null : null;

  return (
    <div className="flex h-full">
      {/* Project sidebar — ukrywany podczas przeglądania taska i jego workspace'a.
          Na małych ekranach to chowany drawer (fixed + translate), na md+ statyczna kolumna. */}
      {!viewingTask && (
      <>
      {/* backdrop tylko na mobile, gdy drawer otwarty */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-30 bg-black/50 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-border bg-bg-elevated transition-transform duration-200 md:static md:z-auto md:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center gap-2.5 px-4 py-4">
          <button
            onClick={() => setSidebarOpen(false)}
            className="-ml-1 rounded-md p-1 text-text-muted hover:bg-bg-hover hover:text-text md:hidden"
            title="Zamknij panel"
          >
            <CloseIcon />
          </button>
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-accent-hover text-sm font-bold text-white">
            ab
          </div>
          <span className="font-semibold tracking-tight">agent-board</span>
        </div>
        <div className="px-4 pb-1 text-xs font-medium uppercase tracking-wider text-text-faint">Projekty</div>
        <button
          onClick={() => setShowNewProject(true)}
          className="mx-2 mt-1 rounded-lg border border-border px-3 py-2 text-sm text-text-muted transition-colors hover:bg-bg-hover hover:text-text"
        >
          + Nowy projekt
        </button>
        <div className="mt-1 flex-1 overflow-y-auto px-2">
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
          {projects.length === 0 && <p className="px-3 py-3 text-sm text-text-muted">Brak projektów.</p>}

          <div className="px-1 pb-1 pt-4 text-xs font-medium uppercase tracking-wider text-text-faint">Workspaces</div>
          {workspaces.map((w) => (
            <button
              key={w.id}
              onClick={() => navTo(`/workspaces/${w.id}`)}
              className={`group relative mb-0.5 flex w-full flex-col gap-0.5 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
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
          ))}
          {workspaces.length === 0 && <p className="px-3 py-3 text-sm text-text-muted">Brak aktywnych workspace'ów.</p>}
        </div>
      </aside>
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
              title="Pokaż panel"
            >
              <MenuIcon />
            </button>
            <div className="text-lg">Brak aktywnego projektu</div>
            <button onClick={() => setShowNewProject(true)} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover">
              + Nowy projekt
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
    </div>
  );
}

// Widok taska pod własnym URL-em (/tasks/:id) — ładuje task + stage'e projektu po odświeżeniu.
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

  if (error) return <RouteMessage>Nie znaleziono taska (mógł zostać usunięty).</RouteMessage>;
  if (!task) return <RouteMessage>Ładowanie taska…</RouteMessage>;
  return <TaskModal task={task} stages={stages} onClose={() => navigate(`/projects/${task.projectId}`)} />;
}

// Widok workspace'a pod własnym URL-em (/workspaces/:id). Preferuje obiekt z globalnej listy
// (żywe statusy co 4 s); gdy go tam nie ma (np. świeże odświeżenie) — dociąga po ID.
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
  if (!workspace) return <RouteMessage>{error ? "Nie znaleziono workspace'a." : "Ładowanie workspace'a…"}</RouteMessage>;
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
  const { sortFor, setSort } = useColumnSorts();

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
          title="Pokaż panel"
          className="-ml-1 rounded-md p-1.5 text-text-muted transition-colors hover:bg-bg-hover hover:text-text md:hidden"
        >
          <MenuIcon />
        </button>
        <h1 className="truncate text-base font-semibold tracking-tight">{project.name}</h1>
        <button
          onClick={() => setShowSettings(true)}
          title="Ustawienia projektu"
          className="flex-shrink-0 rounded-md p-1.5 text-text-faint transition-colors hover:bg-bg-hover hover:text-text"
        >
          <GearIcon />
        </button>
        <span className="ml-1 hidden truncate font-mono text-xs text-text-faint lg:inline">{project.repoPath}</span>
        <span className="hidden flex-shrink-0 rounded-md bg-bg-panel px-2 py-0.5 font-mono text-xs text-text-muted sm:inline">{project.defaultBranch}</span>
        {project.available === false && (
          <span className="flex-shrink-0 rounded-md bg-status-exited/20 px-2 py-0.5 text-xs text-status-exited">repo niedostępne</span>
        )}
        <button
          onClick={openNewTask}
          className="ml-auto flex-shrink-0 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-accent-hover sm:px-3.5"
        >
          + Nowy task
        </button>
      </header>

      <div className="flex flex-1 gap-3 overflow-x-auto p-4">
        {stages.map((stage) => {
          const sort = sortFor(stage.id);
          const colTasks = sortTasks(tasks.filter((t) => t.stageId === stage.id), sort);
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
              className={`flex w-72 flex-shrink-0 flex-col rounded-xl border bg-bg-elevated transition-colors ${
                dragOver === stage.id ? "border-accent ring-1 ring-accent/40" : "border-border"
              }`}
            >
              <div className="flex items-center gap-2 px-3 pb-1.5 pt-2.5">
                <span className="min-w-0 truncate text-sm font-semibold text-text" title={stage.name}>{stage.name}</span>
                <ColumnSortControl stageName={stage.name} sort={sort} onChange={(s) => setSort(stage.id, s)} />
                <span className="flex-shrink-0 rounded-md bg-bg-panel px-1.5 py-0.5 text-xs text-text-faint">{colTasks.length}</span>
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

function ColumnSortControl({
  stageName,
  sort,
  onChange,
}: {
  stageName: string;
  sort: ColumnSort;
  onChange: (sort: ColumnSort) => void;
}) {
  const active = sort.key !== "position";
  const dirLabel = sort.dir === "desc" ? "Malejąco" : "Rosnąco";
  return (
    <div className={`ml-auto flex flex-shrink-0 items-center gap-0.5 text-xs ${active ? "text-accent" : "text-text-faint"}`}>
      <select
        value={sort.key}
        onChange={(e) => {
          const key = e.target.value as SortKey;
          // Nowe kryterium startuje malejąco: najnowsze / najpilniejsze na górze.
          onChange(key === "position" ? DEFAULT_SORT : { key, dir: "desc" });
        }}
        title="Sortowanie kolumny"
        aria-label={`Sortowanie kolumny ${stageName}`}
        className="cursor-pointer rounded-md bg-bg-elevated py-0.5 outline-none transition-colors hover:bg-bg-hover hover:text-text focus-visible:ring-1 focus-visible:ring-accent"
      >
        {SORT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value} className="bg-bg-panel text-text">
            {o.label}
          </option>
        ))}
      </select>
      {active && (
        <button
          onClick={() => onChange({ ...sort, dir: sort.dir === "desc" ? "asc" : "desc" })}
          title={`${dirLabel} — kliknij, aby odwrócić`}
          aria-label={`${dirLabel} — odwróć kolejność kolumny ${stageName}`}
          className="rounded-md px-1 py-0.5 transition-colors hover:bg-bg-hover hover:text-text"
        >
          {sort.dir === "desc" ? "↓" : "↑"}
        </button>
      )}
    </div>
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
    <Modal onClose={onClose} title="Nowy task">
      {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}
      <Field label="Tytuł">
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} className="input" placeholder="np. Dodaj logowanie OAuth" />
      </Field>
      <Field label="Opis">
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={6}
          className="input resize-y font-mono"
          placeholder="Opis staje się pierwszym promptem agenta po uruchomieniu workspace'a…"
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Status (kolumna)">
          <select value={stageId} onChange={(e) => setStageId(e.target.value)} className="input">
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Priorytet">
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
        💡 Opis zostanie wysłany jako pierwszy prompt do Claude Code przy starcie nowej sesji workspace'a.
      </p>
      <ModalActions onClose={onClose} onSubmit={submit} disabled={busy || !title.trim()} label={busy ? "Tworzę…" : "Utwórz task"} />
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.updateProject(project.id, { name: name.trim(), defaultBranch: defaultBranch.trim() });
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
    <Modal onClose={onClose} title="Ustawienia projektu">
      {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}
      <Field label="Nazwa">
        <input value={name} onChange={(e) => setName(e.target.value)} className="input" />
      </Field>
      <Field label="Katalog repo">
        <input value={project.repoPath} disabled className="input cursor-not-allowed font-mono opacity-60" />
      </Field>
      <Field label="Gałąź bazowa">
        <input value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} className="input font-mono" />
      </Field>
      <div className="mt-2 flex items-center justify-between">
        <button
          onClick={() => setConfirmDelete(true)}
          disabled={busy}
          className="rounded-lg border border-status-exited/40 px-3 py-2 text-sm text-status-exited transition-colors hover:bg-status-exited/10 disabled:opacity-50"
        >
          Usuń projekt
        </button>
        <div className="flex gap-2">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover">
            Anuluj
          </button>
          <button
            onClick={save}
            disabled={busy || !name.trim()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            Zapisz
          </button>
        </div>
      </div>
    </Modal>
    {confirmDelete && (
      <ConfirmDialog
        danger
        title={`Usunąć projekt „${project.name}"?`}
        body={
          <>
            Worktree wszystkich workspace'ów tego projektu zostaną usunięte z dysku, a taski skasowane. Tej operacji nie można cofnąć.
          </>
        }
        confirmLabel="Usuń projekt"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={remove}
      />
    )}
    </>
  );
}

function NewProjectModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const p = await api.createProject({ name, repoPath, defaultBranch });
      onCreated(p.id);
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} title="Nowy projekt">
      {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}
      <Field label="Nazwa">
        <input value={name} onChange={(e) => setName(e.target.value)} className="input" placeholder="Mój projekt" />
      </Field>
      <Field label="Ścieżka do repo na dysku">
        <input value={repoPath} onChange={(e) => setRepoPath(e.target.value)} className="input font-mono" placeholder="/home/user/projekt" />
      </Field>
      <Field label="Gałąź bazowa">
        <input value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} className="input font-mono" />
      </Field>
      <ModalActions onClose={onClose} onSubmit={submit} disabled={busy || !name || !repoPath} label={busy ? "Tworzę…" : "Utwórz"} />
    </Modal>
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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="mb-3 block">
      <span className="text-xs font-medium text-text-muted">{label}</span>
      {children}
    </label>
  );
}

function ModalActions({ onClose, onSubmit, disabled, label }: { onClose: () => void; onSubmit: () => void; disabled: boolean; label: string }) {
  return (
    <div className="mt-1 flex justify-end gap-2">
      <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover">
        Anuluj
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
