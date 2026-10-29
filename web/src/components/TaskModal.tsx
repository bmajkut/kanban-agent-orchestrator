import { useEffect, useState } from "react";
import { api, ApiError } from "../api.ts";
import { notifyChanged, useStore } from "../store.ts";
import { displayStatus } from "../status.ts";
import type { Branches, CreateWorkspaceOpts, Priority, Project, Stage, Task, Workspace, WorkspaceMode } from "../types.ts";
import { useAgentTypes } from "../useAgentTypes.ts";
import { useSidebarWidth } from "../useSidebarWidth.ts";
import { AccordionSection } from "./AccordionSection.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { SidebarButton } from "./Sidebar.tsx";
import { CloseIcon, ErrorBox, Field, MenuIcon, Modal, ModalActions, Segmented, StatusDot } from "./ui.tsx";
import { useWorkspaceActions } from "./WorkspaceActions.tsx";
import { WorkspaceActionsMenu } from "./WorkspaceActionsMenu.tsx";
import { WorkspacePanel } from "./WorkspacePanel.tsx";

const PRIORITIES: Priority[] = ["low", "medium", "high", "urgent"];
const PRIO_DOT: Record<Priority, string> = { low: "bg-prio-low", medium: "bg-prio-medium", high: "bg-prio-high", urgent: "bg-prio-urgent" };

const KIND_LABEL: Record<string, string> = { detached: "no branch", scratch: "no git" };

// The task page (/tasks/:id): task details and its workspaces on the left, the selected
// workspace on the right.
export function TaskModal({
  task: initialTask,
  stages,
  project,
  onClose,
}: {
  task: Task;
  stages: Stage[];
  project: Project | null;
  onClose: () => void;
}) {
  const { workspaces: live, changes } = useStore();
  const actions = useWorkspaceActions();
  const [task, setTask] = useState<Task>(initialTask);
  const [list, setList] = useState<Workspace[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [showDeleteTask, setShowDeleteTask] = useState(false);
  const [deleteTaskBranches, setDeleteTaskBranches] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [taskOpen, setTaskOpen] = useState(true);
  const [wsOpen, setWsOpen] = useState(true);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const { width, startResize } = useSidebarWidth("agent-board:task-sidebar-width", 272);

  useEffect(() => {
    let cancelled = false;
    api.listWorkspaces(task.id).then(
      (ws) => {
        if (cancelled) return;
        setList(ws);
        setSelected((cur) => (cur && ws.some((w) => w.id === cur) ? cur : ws.find((w) => w.status === "active")?.id ?? ws[0]?.id ?? null));
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [task.id, changes]);

  // Active workspaces get their live status from the store.
  const workspaces = list.map((w) => {
    const l = live.find((x) => x.id === w.id);
    return l ? { ...w, ...l } : w;
  });
  const sel = workspaces.find((w) => w.id === selected) ?? null;
  const lastStage = stages[stages.length - 1];

  const afterStageChange = (updated: Task, previousStageId: string) => {
    setTask(updated);
    notifyChanged();
    const active = workspaces.filter((w) => w.status === "active");
    if (lastStage && updated.stageId === lastStage.id && previousStageId !== lastStage.id && active.length) {
      actions.archiveMany(`"${updated.title}" is done — archive its workspace${active.length > 1 ? "s" : ""}?`, active);
    }
  };

  const moveTo = async (stageId: string) => {
    if (stageId === task.stageId) return;
    const prev = task.stageId;
    try {
      afterStageChange(await api.updateTask(task.id, { stageId }), prev);
    } catch {
      /* the select snaps back to the stored stage */
    }
  };

  const select = (id: string) => {
    setSelected(id);
    setDrawer(false);
  };

  return (
    <>
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5 sm:px-4">
          <SidebarButton />
          <button
            onClick={onClose}
            className="-ml-1 inline-flex min-w-0 flex-shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-sm text-text-muted transition-colors hover:bg-bg-hover hover:text-text"
          >
            <span className="text-base leading-none">←</span>
            <span className="max-w-[10rem] truncate">{project?.name ?? "Board"}</span>
          </button>
          <button
            onClick={() => setDrawer(true)}
            className="flex-shrink-0 rounded-md border border-border p-1 text-text-muted transition-colors hover:bg-bg-hover hover:text-text md:hidden"
            title="Task and its workspaces"
          >
            <MenuIcon size={16} />
          </button>
          <div className="mx-1 h-4 w-px flex-shrink-0 bg-border" />
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-text">{task.title}</h1>
          <select
            value={task.stageId}
            onChange={(e) => moveTo(e.target.value)}
            title="Move the task to another column"
            className="input mt-0 w-auto flex-shrink-0 py-1 text-xs"
          >
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div className="relative flex min-h-0 flex-1">
          {drawer && <div className="absolute inset-0 z-20 bg-black/50 md:hidden" onClick={() => setDrawer(false)} />}
          <div
            style={{ width }}
            className={`absolute inset-y-0 left-0 z-30 flex max-w-[90vw] flex-col overflow-y-auto border-r border-border bg-bg-elevated transition-transform duration-200 md:static md:z-auto md:translate-x-0 md:bg-transparent md:transition-none ${
              drawer ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            <div className="flex items-center justify-between px-4 py-2 md:hidden">
              <span className="text-xs font-medium uppercase tracking-wide text-text-faint">Task</span>
              <button onClick={() => setDrawer(false)} className="rounded-md p-1 text-text-muted hover:bg-bg-hover hover:text-text" title="Close panel">
                <CloseIcon size={16} />
              </button>
            </div>

            <AccordionSection title="Task" open={taskOpen} onToggle={() => setTaskOpen((v) => !v)}>
              <div className="px-4 pb-4">
                <h2 className="text-sm font-semibold leading-snug text-text">{task.title}</h2>
                {task.priority !== "medium" && (
                  <span className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-bg-panel px-2 py-0.5 text-xs capitalize text-text-muted">
                    <span className={`h-1.5 w-1.5 rounded-full ${PRIO_DOT[task.priority]}`} />
                    {task.priority}
                  </span>
                )}
                <Description text={task.description} />
                <div className="mt-3 flex items-center gap-2">
                  <button onClick={() => setShowEdit(true)} className="btn-secondary flex-1 py-1.5">
                    Edit
                  </button>
                  <button
                    onClick={() => {
                      setDeleteTaskBranches(false);
                      setShowDeleteTask(true);
                    }}
                    className="flex-1 rounded-lg border border-status-exited/40 px-3 py-1.5 text-sm text-status-exited transition-colors hover:bg-status-exited/10"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </AccordionSection>

            <AccordionSection title={`Workspaces (${workspaces.length})`} open={wsOpen} onToggle={() => setWsOpen((v) => !v)}>
              <div className="px-2 pb-2">
                {workspaces.map((w) => {
                  const st = displayStatus(w);
                  return (
                    <div key={w.id} className="group relative mb-1">
                      <button
                        onClick={() => select(w.id)}
                        className={`flex w-full flex-col gap-1 rounded-lg py-2 pl-3 pr-8 text-left ${
                          selected === w.id ? "bg-bg-hover ring-1 ring-border-strong" : "hover:bg-bg-panel"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <StatusDot status={st} pulse={st === "working"} />
                          <span className="truncate text-sm">{w.name}</span>
                        </div>
                        <div className="flex items-center gap-2 pl-4 text-xs text-text-faint">
                          <span className="truncate font-mono">{w.kind === "scratch" ? KIND_LABEL.scratch : w.branch}</span>
                          {w.kind === "detached" && <span className="flex-shrink-0">({KIND_LABEL.detached})</span>}
                          {w.status === "archived" && <span className="flex-shrink-0 rounded bg-bg px-1">archived</span>}
                        </div>
                      </button>
                      <WorkspaceActionsMenu
                        workspace={w}
                        open={menuFor === w.id}
                        onToggle={() => setMenuFor((cur) => (cur === w.id ? null : w.id))}
                        onDeleted={() => setSelected((cur) => (cur === w.id ? null : cur))}
                      />
                    </div>
                  );
                })}
                {workspaces.length === 0 && <p className="px-3 py-3 text-sm text-text-muted">No workspaces yet.</p>}
                <button onClick={() => setShowCreate(true)} className="btn-primary mt-1 w-full">
                  + New workspace
                </button>
              </div>
            </AccordionSection>
          </div>

          <div
            onMouseDown={startResize}
            title="Drag to resize"
            style={{ left: width }}
            className="absolute inset-y-0 z-30 hidden w-3 -translate-x-1/2 cursor-col-resize md:block"
          >
            <div className="mx-auto h-full w-px bg-transparent transition-colors hover:bg-accent/50" />
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            {sel ? (
              <WorkspacePanel
                key={sel.id}
                workspace={sel}
                header={
                  <>
                    <span className="truncate text-sm font-medium">{sel.name}</span>
                    {KIND_LABEL[sel.kind] && (
                      <span className="flex-shrink-0 rounded bg-bg-panel px-1.5 py-0.5 text-[11px] text-text-faint">{KIND_LABEL[sel.kind]}</span>
                    )}
                  </>
                }
              />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-text-muted">
                <div>No workspace yet — one gives the agent its own folder{project?.hasRepo ? " and branch" : ""} for this task.</div>
                <button onClick={() => setShowCreate(true)} className="btn-primary">
                  + New workspace
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {showCreate && project && (
        <CreateWorkspaceModal
          task={task}
          project={project}
          onClose={() => setShowCreate(false)}
          onCreated={(w) => {
            setShowCreate(false);
            setList((cur) => [...cur, w]);
            select(w.id);
          }}
        />
      )}
      {showEdit && (
        <EditTaskModal
          task={task}
          stages={stages}
          onClose={() => setShowEdit(false)}
          onSaved={(updated) => {
            setShowEdit(false);
            afterStageChange(updated, task.stageId);
          }}
        />
      )}
      {showDeleteTask && (
        <ConfirmDialog
          danger
          title={`Delete task "${task.title}"?`}
          body={
            <>
              The task and its {workspaces.length} workspace{workspaces.length === 1 ? "" : "s"} are deleted — including their folders on disk and the
              agent conversations. This action cannot be undone.
            </>
          }
          confirmLabel="Delete task"
          onCancel={() => setShowDeleteTask(false)}
          onConfirm={async () => {
            await api.deleteTask(task.id, deleteTaskBranches);
            notifyChanged();
            onClose();
          }}
        >
          {workspaces.some((w) => w.kind === "worktree") && (
            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
              <input
                type="checkbox"
                checked={deleteTaskBranches}
                onChange={(e) => setDeleteTaskBranches(e.target.checked)}
                className="h-4 w-4 accent-status-exited"
              />
              <span>Also delete the workspaces' branches</span>
            </label>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

function Description({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  if (!text) return <p className="mt-3 text-sm text-text-faint">No description.</p>;
  const long = text.length > 400 || text.split("\n").length > 8;
  return (
    <div className="mt-3">
      <p className={`whitespace-pre-wrap break-words text-sm text-text-muted ${long && !expanded ? "line-clamp-[8]" : ""}`}>{text}</p>
      {long && (
        <button onClick={() => setExpanded((v) => !v)} className="mt-1 text-xs text-accent hover:underline">
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

function EditTaskModal({ task, stages, onClose, onSaved }: { task: Task; stages: Stage[]; onClose: () => void; onSaved: (t: Task) => void }) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [stageId, setStageId] = useState(task.stageId);
  const [priority, setPriority] = useState<Priority>(task.priority);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.updateTask(task.id, { title: title.trim(), description: description.trim(), stageId, priority }));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  return (
    <Modal title="Edit task" onClose={onClose} onSubmit={submit}>
      <Field label="Title" required>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} className="input" />
      </Field>
      <Field label="Description" hint="Only new conversations get it — running ones already received their first message.">
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={7} className="input resize-y font-mono text-xs" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Column">
          <select value={stageId} onChange={(e) => setStageId(e.target.value)} className="input">
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)} className="input capitalize">
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ErrorBox error={error} />
      <ModalActions onClose={onClose} onSubmit={submit} disabled={busy || !title.trim()} label={busy ? "Saving…" : "Save"} />
    </Modal>
  );
}

const MODE_HINT: Record<WorkspaceMode, string> = {
  new: "A new branch named after the workspace, starting from the base branch.",
  existing: "Continue on an existing branch — earlier work or a colleague's PR. A remote branch gets a local branch that tracks it.",
  detached: "Checks out a ref without creating a branch — for reviews and experiments. The agent can still create a branch itself.",
  scratch: "An empty folder without git — for work that doesn't touch this repository.",
};

function CreateWorkspaceModal({
  task,
  project,
  onClose,
  onCreated,
}: {
  task: Task;
  project: Project;
  onClose: () => void;
  onCreated: (w: Workspace) => void;
}) {
  const repo = project.hasRepo;
  const agentTypes = useAgentTypes();
  const [mode, setMode] = useState<WorkspaceMode>(repo ? "new" : "scratch");
  const [name, setName] = useState("");
  const [base, setBase] = useState("");
  const [branch, setBranch] = useState("");
  const [ref, setRef] = useState("");
  const [branches, setBranches] = useState<Branches>({ local: [], remote: [] });
  const [fetching, setFetching] = useState(false);
  const [agentType, setAgentType] = useState(project.defaultAgentType);
  const [startNow, setStartNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (repo) api.branches(project.id).then(setBranches, setError);
  }, [project.id, repo]);

  const fetchNow = async () => {
    setFetching(true);
    setError(null);
    try {
      setBranches(await api.fetch(project.id));
    } catch (e) {
      setError(e);
    } finally {
      setFetching(false);
    }
  };

  const valid = mode !== "existing" || !!branch.trim();

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const opts: CreateWorkspaceOpts = { mode, name: name.trim() || undefined, agentType, start: startNow };
      if (mode === "new" && base.trim()) opts.baseBranch = base.trim();
      if (mode === "existing") opts.branch = branch.trim();
      if (mode === "detached" && ref.trim()) opts.branch = ref.trim();
      const w = await api.createWorkspace(task.id, opts);
      notifyChanged();
      onCreated(w);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  const enableLongPaths = async () => {
    try {
      await api.enableLongPaths(project.id);
      await submit();
    } catch (e) {
      setError(e);
    }
  };

  const defaultBase = project.baseFromRemote ? `origin/${project.defaultBranch}` : project.defaultBranch ?? "";
  const selectedAgent = agentTypes.find((a) => a.id === agentType);
  const allBranches = [...branches.local, ...branches.remote];

  return (
    <Modal title="New workspace" onClose={onClose} onSubmit={submit}>
      {repo ? (
        <Segmented<WorkspaceMode>
          value={mode}
          onChange={setMode}
          options={[
            { value: "new", label: "New branch" },
            { value: "existing", label: "Existing" },
            { value: "detached", label: "No branch" },
            { value: "scratch", label: "No git" },
          ]}
        />
      ) : (
        <p className="mb-3 text-xs text-text-faint">This project has no repository — the workspace is an empty folder.</p>
      )}
      {repo && <p className="-mt-2 mb-3 text-xs text-text-faint">{MODE_HINT[mode]}</p>}

      <datalist id="ws-branches">
        {allBranches.map((b) => (
          <option key={b} value={b} />
        ))}
      </datalist>

      {mode === "existing" && (
        <BranchField label="Branch" value={branch} onChange={setBranch} placeholder="type to search local and origin/… branches" onFetch={fetchNow} fetching={fetching} />
      )}
      {mode === "detached" && (
        <BranchField label="Check out" value={ref} onChange={setRef} placeholder={defaultBase} onFetch={fetchNow} fetching={fetching} />
      )}

      <Field label="Name" hint={mode === "new" ? "Also the branch name (with the project's prefix)." : undefined}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={mode === "existing" && branch ? branch : task.title}
          className="input"
        />
      </Field>

      {mode === "new" && (
        <BranchField label="Base branch" value={base} onChange={setBase} placeholder={defaultBase} onFetch={fetchNow} fetching={fetching} />
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Agent" hint={selectedAgent && !selectedAgent.supportsResume ? "Can't resume its conversation after a stop." : undefined}>
          <select value={agentType} onChange={(e) => setAgentType(e.target.value)} className="input">
            {(agentTypes.length ? agentTypes : [{ id: agentType, label: agentType, supportsResume: true }]).map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
        <label className="mb-3 flex cursor-pointer items-center gap-2.5 self-end pb-2.5 text-sm">
          <input type="checkbox" checked={startNow} onChange={(e) => setStartNow(e.target.checked)} className="h-4 w-4 accent-accent" />
          Start the agent right away
        </label>
      </div>

      <ErrorBox error={error}>
        {error instanceof ApiError && error.code === "LONG_PATHS" && (
          <button onClick={enableLongPaths} className="btn-secondary">
            Enable long paths and retry
          </button>
        )}
      </ErrorBox>
      <ModalActions
        onClose={onClose}
        onSubmit={submit}
        disabled={busy || !valid}
        label={busy ? (mode === "scratch" ? "Creating…" : "Creating worktree…") : "Create workspace"}
      />
    </Modal>
  );
}

function BranchField({
  label,
  value,
  onChange,
  placeholder,
  onFetch,
  fetching,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  onFetch: () => void;
  fetching: boolean;
}) {
  return (
    <Field label={label}>
      <div className="mt-1 flex gap-2">
        <input list="ws-branches" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="input mt-0 font-mono" />
        <button type="button" onClick={onFetch} disabled={fetching} title="git fetch — refresh the remote branches" className="btn-secondary mt-0 flex-shrink-0">
          {fetching ? "Fetching…" : "Fetch"}
        </button>
      </div>
    </Field>
  );
}
