import { useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import type { Project, Stage, Task, Priority, Workspace, RuntimeStatus } from "../types.ts";
import { GithubLinks, StateBadge } from "../team/Decision.tsx";
import { TeamColumn } from "../team/TeamColumn.tsx";
import { isWaiting, teamApi, type Agent, type Automation } from "../team/teamApi.ts";
import { DEFAULT_SORT, SORT_OPTIONS, sortTasks, useColumnSorts, type ColumnSort, type SortKey } from "../taskSort.ts";
import { ErrorBanner, Field, Modal, ModalActions, PRIORITIES, STATUS_LABEL, STATUS_TEXT, prioMeta, statusDot } from "../ui.tsx";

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
  onOpenTask,
}: {
  project: Project;
  search: string;
  workspaces: Workspace[];
  newTaskRequested: boolean; // set by the top bar's "+ New task"
  onNewTaskHandled: () => void;
  refreshKey: number; // bumped when a task changes elsewhere (task panel)
  onOpenTask: (taskId: string) => void;
}) {
  const [stages, setStages] = useState<Stage[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [dragTask, setDragTask] = useState<string | null>(null);
  // where the dragged card would land: column + the card it goes before (null = end)
  const [drop, setDrop] = useState<{ stageId: string; beforeId: string | null } | null>(null);
  const [newTaskStage, setNewTaskStage] = useState<string | null>(null);

  const { sortFor, setSort } = useColumnSorts();
  const isSorted = (stageId: string) => sortFor(stageId).key !== "position";

  const [agents, setAgents] = useState<Agent[]>([]);
  const [auto, setAuto] = useState<Automation | null>(null);
  const busy = useRef(false); // dragging or saving a move — don't replace the tasks underneath

  const loadTeam = async () => {
    const [ag, au] = await Promise.all([teamApi.agents(project.id), teamApi.automation(project.id)]);
    setAgents(ag);
    setAuto(au);
  };

  const load = async () => {
    const s = await api.listStages(project.id);
    setStages(s);
    setTasks(await api.listTasks(project.id));
    return s;
  };
  useEffect(() => {
    load();
  }, [project.id, refreshKey]);

  // The agent team changes the board in the background.
  useEffect(() => {
    const poll = () => {
      if (busy.current) return;
      api.listTasks(project.id).then((ts) => !busy.current && setTasks(ts)).catch(() => {});
      loadTeam().catch(() => {});
    };
    loadTeam().catch(() => {});
    const t = setInterval(poll, 4000);
    return () => clearInterval(t);
  }, [project.id]);

  useEffect(() => {
    if (!newTaskRequested) return;
    onNewTaskHandled();
    (async () => {
      const s = stages.length ? stages : await load();
      setNewTaskStage(s[0]?.id ?? null);
    })();
  }, [newTaskRequested]);

  // Full (unfiltered) manual order of a column, top to bottom.
  const columnIds = (list: Task[], stageId: string) =>
    sortTasks(list.filter((t) => t.stageId === stageId), DEFAULT_SORT).map((t) => t.id);

  // Put a task into a column at `index` of that column (without the task itself).
  const moveTask = async (taskId: string, stageId: string, index: number) => {
    busy.current = true;
    setTasks((ts) => {
      const ids = columnIds(ts, stageId).filter((id) => id !== taskId);
      ids.splice(index, 0, taskId);
      return ts.map((t) => (t.id === taskId ? { ...t, stageId } : t)).map((t) => (ids.includes(t.id) ? { ...t, position: ids.indexOf(t.id) } : t));
    });
    try {
      await api.moveTask(taskId, stageId, index);
    } finally {
      busy.current = false;
      load();
    }
  };

  const dropAt = (taskId: string, stageId: string, beforeId: string | null) => {
    // A sorted column decides the place itself: only a change of column counts.
    if (isSorted(stageId) && tasks.find((t) => t.id === taskId)?.stageId === stageId) return;
    const ids = columnIds(tasks, stageId).filter((id) => id !== taskId);
    const at = beforeId ? ids.indexOf(beforeId) : -1;
    moveTask(taskId, stageId, at === -1 ? ids.length : at);
  };

  // Card under the pointer → insert before the first card whose middle is below it.
  const beforeIdAt = (column: HTMLElement, stageId: string, y: number): string | null => {
    if (isSorted(stageId)) return null;
    for (const el of column.querySelectorAll<HTMLElement>("[data-task-id]")) {
      if (el.dataset.taskId === dragTask) continue;
      const r = el.getBoundingClientRect();
      if (y < r.top + r.height / 2) return el.dataset.taskId!;
    }
    return null;
  };

  // Alt+↑/↓ moves the focused card within its column, Alt+←/→ to the neighbouring column.
  const onCardKey = (e: React.KeyboardEvent, t: Task) => {
    if (!e.altKey || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const ids = columnIds(tasks, t.stageId);
    const i = ids.indexOf(t.id);
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (isSorted(t.stageId)) return;
      const to = e.key === "ArrowUp" ? i - 1 : i + 1;
      if (to < 0 || to >= ids.length) return;
      moveTask(t.id, t.stageId, to);
    } else {
      const si = stages.findIndex((s) => s.id === t.stageId) + (e.key === "ArrowLeft" ? -1 : 1);
      const target = stages[si];
      if (!target) return;
      const end = columnIds(tasks, target.id).length;
      moveTask(t.id, target.id, isSorted(target.id) ? end : Math.min(i, end));
    }
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-task-id="${t.id}"]`)?.focus());
  };

  const endDrag = () => {
    setDragTask(null);
    setDrop(null);
  };

  const q = search.trim().toLowerCase();
  const matches = (t: Task) => !q || t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);

  return (
    <>
      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3 sm:p-4">
        <TeamColumn projectId={project.id} agents={agents} auto={auto} stages={stages} reload={() => void loadTeam()} onBoardChanged={() => void load()} />
        {stages.map((stage) => {
          const sort = sortFor(stage.id);
          const sorted = isSorted(stage.id);
          const colTasks = sortTasks(tasks.filter((t) => t.stageId === stage.id && matches(t)), sort);
          return (
            <section
              key={stage.id}
              aria-label={stage.name}
              onDragOver={(e) => {
                if (!dragTask) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const beforeId = beforeIdAt(e.currentTarget, stage.id, e.clientY);
                if (drop?.stageId !== stage.id || drop.beforeId !== beforeId) setDrop({ stageId: stage.id, beforeId });
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop((d) => (d?.stageId === stage.id ? null : d));
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragTask) dropAt(dragTask, stage.id, beforeIdAt(e.currentTarget, stage.id, e.clientY));
                endDrag();
              }}
              className={`flex min-w-[280px] flex-1 basis-0 flex-col rounded-xl border bg-bg-elevated transition-colors ${
                drop?.stageId === stage.id ? "border-accent/60" : "border-border"
              }`}
            >
              <div className="flex items-center gap-2 px-3.5 pb-2 pt-3">
                <span className="text-sm font-semibold text-text">{stage.name}</span>
                <span className="rounded-md bg-bg-panel px-1.5 py-0.5 text-xs text-text-muted">{colTasks.length}</span>
                <ColumnSortControl stageName={stage.name} sort={sort} onChange={(s) => setSort(stage.id, s)} />
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2 pt-1">
                {colTasks.map((t) => {
                  const pm = prioMeta(t.priority);
                  const st = taskStatus(t.id, workspaces);
                  // drop indicator: a line drawn above (or below the last) card, no layout shift
                  const lineAbove = drop?.stageId === stage.id && drop.beforeId === t.id;
                  const lineBelow = !sorted && drop?.stageId === stage.id && drop.beforeId === null && t.id === colTasks.filter((x) => x.id !== dragTask).at(-1)?.id;
                  return (
                    <button
                      key={t.id}
                      data-task-id={t.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", t.id);
                        busy.current = true;
                        setDragTask(t.id);
                      }}
                      onDragEnd={() => {
                        busy.current = false;
                        endDrag();
                      }}
                      onKeyDown={(e) => onCardKey(e, t)}
                      onClick={() => onOpenTask(t.id)}
                      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
                      className={`block w-full cursor-grab rounded-[10px] border bg-bg-panel p-3 text-left transition-colors hover:border-border-strong hover:bg-bg-hover active:cursor-grabbing ${isWaiting(t.autoState) ? "border-status-waiting/60" : "border-border"} ${
                        dragTask === t.id ? "opacity-40" : ""
                      } ${
                        lineAbove || lineBelow
                          ? `relative before:pointer-events-none before:absolute before:inset-x-0 before:h-[3px] before:rounded-full before:bg-accent-hover ${lineAbove ? "before:-top-[6.5px]" : "before:-bottom-[6.5px]"}`
                          : ""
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
                        {t.autoState && t.autoState !== "closed" && <StateBadge state={t.autoState} />}
                        <GithubLinks t={t} />
                      </div>
                      {t.waitReason && t.autoState !== "closed" && <div className="mt-1.5 line-clamp-2 text-xs text-status-waiting">{t.waitReason}</div>}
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
  const dirLabel = sort.dir === "desc" ? "Descending" : "Ascending";
  return (
    <div className={`ml-auto flex flex-shrink-0 items-center gap-0.5 text-xs ${active ? "text-accent" : "text-text-muted"}`}>
      <select
        value={sort.key}
        onChange={(e) => {
          const key = e.target.value as SortKey;
          // A new criterion starts descending: newest / most urgent on top.
          onChange(key === "position" ? DEFAULT_SORT : { key, dir: "desc" });
        }}
        title="Sort column"
        aria-label={`Sort column ${stageName}`}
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
          title={`${dirLabel} — click to reverse`}
          aria-label={`${dirLabel} — reverse the order of column ${stageName}`}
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
    <Modal
      onClose={onClose}
      title="New task"
      footer={<ModalActions onClose={onClose} onSubmit={submit} disabled={busy || !title.trim()} label={busy ? "Creating…" : "Create task"} />}
    >
      {error && <ErrorBanner>{error}</ErrorBanner>}
      <Field label="Title">
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} className="input" placeholder="e.g. Add OAuth login" />
      </Field>
      <Field label="Description" tip="Sent to the agent as its first prompt when a new workspace starts.">
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={6}
          className="input resize-y font-mono"
          placeholder="The description becomes the agent's first prompt when the workspace starts…"
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Status (column)" tip="Which kanban column it starts in.">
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
    </Modal>
  );
}

