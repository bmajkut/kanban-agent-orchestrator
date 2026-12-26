import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Project, Stage, Task, Priority, Workspace, RuntimeStatus } from "../types.ts";
import { ErrorBanner, Field, Modal, ModalActions, PRIORITIES, PlusIcon, STATUS_LABEL, STATUS_TEXT, prioMeta, statusDot } from "../ui.tsx";

// Most attention-worthy runtime status among a task's active workspaces (for the card chip).
const STATUS_RANK: RuntimeStatus[] = ["waiting-for-input", "running", "idle", "exited"];
function taskStatus(taskId: string, workspaces: Workspace[]): RuntimeStatus | null {
  const own = workspaces.filter((w) => w.taskId === taskId);
  for (const s of STATUS_RANK) if (own.some((w) => w.runtimeStatus === s)) return s;
  return null;
}

// Kanban board of one project — full width now that navigation lives in the top bar.
export function Board({
  project,
  search,
  workspaces,
  newTaskRequested,
  onNewTaskHandled,
  refreshKey,
  activeTaskId,
  onOpenTask,
}: {
  project: Project;
  search: string;
  workspaces: Workspace[];
  newTaskRequested: boolean; // set by the top bar's "+ New task"
  onNewTaskHandled: () => void;
  refreshKey: number; // bumped when a task changes elsewhere (task panel)
  activeTaskId?: string | null;
  onOpenTask: (taskId: string) => void;
}) {
  const [stages, setStages] = useState<Stage[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [dragTask, setDragTask] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [newTaskStage, setNewTaskStage] = useState<string | null>(null);

  const load = async () => {
    const s = await api.listStages(project.id);
    setStages(s);
    setTasks(await api.listTasks(project.id));
    return s;
  };
  useEffect(() => {
    load();
  }, [project.id, refreshKey]);

  useEffect(() => {
    if (!newTaskRequested) return;
    onNewTaskHandled();
    (async () => {
      const s = stages.length ? stages : await load();
      setNewTaskStage(s[0]?.id ?? null);
    })();
  }, [newTaskRequested]);

  const moveTask = async (taskId: string, stageId: string) => {
    setTasks((ts) => ts.map((t) => (t.id === taskId ? { ...t, stageId } : t)));
    await api.updateTask(taskId, { stageId });
    load();
  };

  const q = search.trim().toLowerCase();
  const matches = (t: Task) => !q || t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);

  return (
    <>
      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3 sm:p-4">
        {stages.map((stage) => {
          const colTasks = tasks.filter((t) => t.stageId === stage.id && matches(t)).sort((a, b) => a.position - b.position);
          return (
            <section
              key={stage.id}
              aria-label={stage.name}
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
              className={`flex min-w-[280px] flex-1 basis-0 flex-col rounded-xl border bg-bg-elevated transition-colors ${
                dragOver === stage.id ? "border-accent ring-1 ring-accent/40" : "border-border"
              }`}
            >
              <div className="flex items-center gap-2 px-3.5 pb-2 pt-3">
                <span className="text-sm font-semibold text-text">{stage.name}</span>
                <span className="rounded-md bg-bg-panel px-1.5 py-0.5 text-xs text-text-muted">{colTasks.length}</span>
                <button
                  onClick={() => setNewTaskStage(stage.id)}
                  aria-label={`Add task to ${stage.name}`}
                  title="Add task"
                  className="ml-auto rounded-md p-1 text-text-muted transition-colors hover:bg-bg-hover hover:text-text"
                >
                  <PlusIcon size={15} />
                </button>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2 pt-1">
                {colTasks.map((t) => {
                  const pm = prioMeta(t.priority);
                  const st = taskStatus(t.id, workspaces);
                  return (
                    <button
                      key={t.id}
                      draggable
                      onDragStart={() => setDragTask(t.id)}
                      onClick={() => onOpenTask(t.id)}
                      className={`block w-full rounded-[10px] border bg-bg-panel p-3 text-left transition-colors hover:border-border-strong hover:bg-bg-hover ${
                        activeTaskId === t.id ? "border-accent" : "border-border"
                      }`}
                    >
                      <div className="text-base leading-5 font-medium text-text">{t.title}</div>
                      {t.description && <div className="mt-1 line-clamp-2 text-xs text-text-muted">{t.description}</div>}
                      <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                        <span className="flex items-center gap-1.5 text-xs text-text-muted">
                          <span className={`h-[7px] w-[7px] rounded-sm ${pm.color}`} />
                          {pm.label}
                        </span>
                        {st && (
                          <span className={`flex items-center gap-1.5 text-xs ${STATUS_TEXT[st]}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${statusDot(st)}`} />
                            {STATUS_LABEL[st]}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
                {q && colTasks.length === 0 && <p className="px-2 py-2 text-xs text-text-faint">No matching tasks.</p>}
              </div>
            </section>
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
      {error && <ErrorBanner>{error}</ErrorBanner>}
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

