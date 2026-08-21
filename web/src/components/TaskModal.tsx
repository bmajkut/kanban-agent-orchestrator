import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Task, Workspace, Stage, Priority } from "../types.ts";
import { Terminal } from "./Terminal.tsx";
import { DiffView } from "./DiffView.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { AccordionSection } from "./AccordionSection.tsx";
import { WorkspaceActionsMenu } from "./WorkspaceActionsMenu.tsx";
import { useSidebarWidth } from "../useSidebarWidth.ts";
import { useAgentTypes } from "../useAgentTypes.ts";

const STATUS_COLOR: Record<string, string> = {
  idle: "bg-status-idle",
  running: "bg-status-running",
  "waiting-for-input": "bg-status-waiting",
  exited: "bg-status-exited",
};

const PRIO: Record<string, { label: string; color: string }> = {
  low: { label: "Low", color: "bg-prio-low" },
  medium: { label: "Medium", color: "bg-prio-medium" },
  high: { label: "High", color: "bg-prio-high" },
  urgent: { label: "Urgent", color: "bg-prio-urgent" },
};
const PRIORITIES: Priority[] = ["low", "medium", "high", "urgent"];

export function TaskModal({ task: initialTask, stages, onClose }: { task: Task; stages: Stage[]; onClose: () => void }) {
  const [task, setTask] = useState<Task>(initialTask);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<"terminal" | "diff">("terminal");
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [showArchive, setShowArchive] = useState(false);
  const [showDeleteTask, setShowDeleteTask] = useState(false);
  const [deleteTaskBranches, setDeleteTaskBranches] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [wsListOpen, setWsListOpen] = useState(false); // sidebar drawer on small screens
  const [taskSectionOpen, setTaskSectionOpen] = useState(true); // sidebar accordion: task details
  const [wsSectionOpen, setWsSectionOpen] = useState(true); // sidebar accordion: workspaces
  const [menuFor, setMenuFor] = useState<string | null>(null); // workspace id whose "..." menu is open
  const [actionTarget, setActionTarget] = useState<Workspace | null>(null); // workspace targeted by archive/delete (may differ from the selected/viewed one)
  const { width: sidebarWidth, startResize: startSidebarResize } = useSidebarWidth("agent-board:task-sidebar-width", 288);

  const reload = async () => {
    const ws = await api.listWorkspaces(task.id);
    setWorkspaces(ws);
    setSelected((cur) => cur ?? ws.find((w) => w.status === "active")?.id ?? ws[0]?.id ?? null);
  };

  useEffect(() => {
    reload();
    const t = setInterval(reload, 4000); // refresh runtime statuses
    return () => clearInterval(t);
  }, [task.id]);

  const sel = workspaces.find((w) => w.id === selected) || null;

  // Once an active workspace is selected, start/resume its session so the terminal is live.
  useEffect(() => {
    if (sel && sel.status === "active") api.startSession(sel.id).then(reload).catch(() => {});
  }, [selected]);

  const createWorkspace = async (opts: { name?: string; mode?: "new" | "existing"; branch?: string; baseBranch?: string; agentType?: string }) => {
    setError(null);
    const w = await api.createWorkspace(task.id, opts);
    await reload();
    setSelected(w.id);
    setShowCreate(false);
    setWsListOpen(false);
  };

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await reload();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <><div className="flex h-full flex-col">
        {/* header */}
        <div className="flex items-center gap-2 border-b border-border px-3 py-3 sm:px-5">
          <button
            onClick={onClose}
            className="-ml-2 inline-flex flex-shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-sm text-text-muted transition-colors hover:bg-bg-hover hover:text-text"
          >
            <span className="text-base leading-none">←</span> Back to project
          </button>
          <button
            onClick={() => setWsListOpen(true)}
            className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-sm text-text-muted transition-colors hover:bg-bg-hover hover:text-text md:hidden"
            title="Show panel"
          >
            <MenuIcon />
          </button>
          <div className="mx-1 h-4 w-px flex-shrink-0 bg-border" />
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-text">{task.title}</h1>
        </div>

        {error && <div className="bg-status-exited/15 px-5 py-2 text-sm text-status-exited">{error}</div>}

        <div className="relative flex min-h-0 flex-1">
          {/* mobile drawer backdrop */}
          {wsListOpen && (
            <div className="absolute inset-0 z-20 bg-black/50 md:hidden" onClick={() => setWsListOpen(false)} />
          )}
          {/* sidebar — drawer on small screens, static + resizable column on md+. Vertical accordion: task details + workspaces. */}
          <div
            style={{ width: sidebarWidth }}
            className={`absolute inset-y-0 left-0 z-30 flex max-w-[90vw] flex-col overflow-y-auto border-r border-border bg-bg-elevated transition-transform duration-200 md:static md:z-auto md:translate-x-0 md:bg-transparent md:transition-none ${
              wsListOpen ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            <div className="flex items-center justify-between px-4 py-2 md:hidden">
              <span className="text-xs font-medium uppercase tracking-wide text-text-faint">Task</span>
              <button
                onClick={() => setWsListOpen(false)}
                className="rounded-md p-1 text-text-muted hover:bg-bg-hover hover:text-text"
                title="Close panel"
              >
                <CloseIcon />
              </button>
            </div>

            <AccordionSection title="Task details" open={taskSectionOpen} onToggle={() => setTaskSectionOpen((v) => !v)}>
              <div className="px-4 pb-4">
                <h2 className="text-sm font-semibold leading-snug text-text">{task.title}</h2>
                <span className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-bg-panel px-2 py-0.5 text-xs text-text-muted">
                  <span className={`h-1.5 w-1.5 rounded-full ${(PRIO[task.priority] || PRIO.medium).color}`} />
                  {(PRIO[task.priority] || PRIO.medium).label}
                </span>
                <div className="mt-3">
                  <div className="mb-1 text-xs font-medium uppercase tracking-wide text-text-faint">Description</div>
                  {task.description ? (
                    <p className="whitespace-pre-wrap text-sm text-text-muted">{task.description}</p>
                  ) : (
                    <p className="text-sm text-text-faint">No description.</p>
                  )}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    onClick={() => setShowEdit(true)}
                    className="flex-1 rounded-lg border border-border px-3 py-1.5 text-sm text-text-muted transition-colors hover:bg-bg-hover hover:text-text"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => { setDeleteTaskBranches(false); setShowDeleteTask(true); }}
                    className="flex-1 rounded-lg border border-status-exited/40 px-3 py-1.5 text-sm text-status-exited transition-colors hover:bg-status-exited/10"
                  >
                    Delete task
                  </button>
                </div>
              </div>
            </AccordionSection>

            <AccordionSection
              title={`Workspaces (${workspaces.length})`}
              open={wsSectionOpen}
              onToggle={() => setWsSectionOpen((v) => !v)}
            >
              <div className="px-2 pb-2">
                {workspaces.map((w) => (
                  <div key={w.id} className="group relative mb-1">
                    <button
                      onClick={() => { setSelected(w.id); setWsListOpen(false); }}
                      className={`flex w-full flex-col gap-1 rounded-lg py-2 pl-3 pr-8 text-left ${
                        selected === w.id ? "bg-bg-hover ring-1 ring-border-strong" : "hover:bg-bg-panel"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 flex-shrink-0 rounded-full ${STATUS_COLOR[w.runtimeStatus]}`} />
                        <span className="truncate text-sm">{w.name}</span>
                        {w.isPrimary && <span className="ml-auto flex-shrink-0 text-xs text-text-faint">primary</span>}
                      </div>
                      <div className="flex items-center gap-2 pl-4 font-mono text-xs text-text-faint">
                        <span className="truncate">{w.branch}</span>
                        {w.status === "archived" && <span className="rounded bg-bg px-1 text-text-faint">archived</span>}
                      </div>
                    </button>
                    <WorkspaceActionsMenu
                      workspace={w}
                      open={menuFor === w.id}
                      onToggle={() => setMenuFor((cur) => (cur === w.id ? null : w.id))}
                      onArchive={() => { setActionTarget(w); setShowArchive(true); setMenuFor(null); }}
                      onResume={() => { setMenuFor(null); act(() => api.resumeWorkspace(w.id)); }}
                      onDelete={() => { setActionTarget(w); setDeleteBranch(false); setShowDelete(true); setMenuFor(null); }}
                    />
                  </div>
                ))}
                {workspaces.length === 0 && <p className="px-3 py-4 text-sm text-text-muted">No workspaces.</p>}
                <button
                  onClick={() => setShowCreate(true)}
                  className="mt-1 w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
                >
                  + New workspace
                </button>
              </div>
            </AccordionSection>
          </div>

          {/* sidebar resize handle — sibling of the sidebar so overflow-y-auto on it can't clip this */}
          <div
            onMouseDown={startSidebarResize}
            title="Drag to resize"
            style={{ left: sidebarWidth }}
            className="absolute inset-y-0 z-30 hidden w-3 -translate-x-1/2 cursor-col-resize md:block"
          >
            <div className="mx-auto h-full w-px bg-transparent transition-colors hover:bg-accent/50" />
          </div>

          {/* main panel */}
          <div className="flex min-w-0 flex-1 flex-col">
            {sel ? (
              <>
                <div className="flex items-center gap-1 border-b border-border px-3 py-2">
                  <Tab active={tab === "terminal"} onClick={() => setTab("terminal")}>
                    Terminal
                  </Tab>
                  <Tab active={tab === "diff"} onClick={() => setTab("diff")}>
                    Diff
                  </Tab>
                </div>
                <WorkspaceMeta workspace={sel} />
                <div className="min-h-0 flex-1">
                  {sel.status === "archived" ? (
                    <div className="p-8 text-center text-text-muted">
                      Workspace archived (worktree removed from disk). Open its <b>⋮</b> menu in the sidebar and click <b>Resume</b> to recreate the worktree and session.
                    </div>
                  ) : tab === "terminal" ? (
                    <Terminal key={sel.id} workspaceId={sel.id} />
                  ) : (
                    <DiffView key={sel.id} workspaceId={sel.id} />
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-text-muted">
                Select a workspace or create a new one — the worktree will be created automatically.
              </div>
            )}
          </div>
        </div>
      </div>
    {showCreate && (
      <CreateWorkspaceModal
        projectId={task.projectId}
        defaultName={task.title}
        onClose={() => setShowCreate(false)}
        onCreate={createWorkspace}
      />
    )}
    {showEdit && (
      <EditTaskModal
        task={task}
        stages={stages}
        onClose={() => setShowEdit(false)}
        onSaved={(updated) => {
          setTask(updated);
          setShowEdit(false);
        }}
      />
    )}
    {showDeleteTask && (
      <ConfirmDialog
        danger
        title={`Delete task "${task.title}"?`}
        body={
          <>
            This will cascade-delete the task and its {workspaces.length} workspace
            {workspaces.length === 1 ? "" : "s"} — including their worktrees on disk and their
            agent conversation history (terminal logs + Claude sessions). This action cannot be undone.
          </>
        }
        confirmLabel="Delete task"
        onCancel={() => setShowDeleteTask(false)}
        onConfirm={async () => {
          await api.deleteTask(task.id, deleteTaskBranches);
          onClose();
        }}
      >
        {workspaces.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
            <input
              type="checkbox"
              checked={deleteTaskBranches}
              onChange={(e) => setDeleteTaskBranches(e.target.checked)}
              className="h-4 w-4 accent-status-exited"
            />
            <span>Also delete all workspace branches</span>
          </label>
        )}
      </ConfirmDialog>
    )}
    {showArchive && actionTarget && (
      <ConfirmDialog
        title={`Archive workspace "${actionTarget.name}"?`}
        body={
          <>
            The worktree will be removed from disk (freeing up space), but the agent conversation history will be kept. You can <b>Resume</b> at any time — the worktree will be recreated on the same branch and the session reattached.
          </>
        }
        confirmLabel="Archive"
        onCancel={() => setShowArchive(false)}
        onConfirm={async () => {
          await api.archiveWorkspace(actionTarget.id);
          setShowArchive(false);
          await reload();
        }}
      />
    )}
    {showDelete && actionTarget && (
      <ConfirmDialog
        danger
        title={`Delete workspace "${actionTarget.name}"?`}
        body={
          <>
            The worktree will be removed from disk, and the agent conversation history (terminal logs + Claude session) will be deleted. This action cannot be undone.
          </>
        }
        confirmLabel="Delete workspace"
        onCancel={() => setShowDelete(false)}
        onConfirm={async () => {
          await api.deleteWorkspace(actionTarget.id, deleteBranch);
          setShowDelete(false);
          setSelected((cur) => (cur === actionTarget.id ? null : cur));
          await reload();
        }}
      >
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
          <input type="checkbox" checked={deleteBranch} onChange={(e) => setDeleteBranch(e.target.checked)} className="h-4 w-4 accent-status-exited" />
          <span>
            Also delete branch <span className="font-mono text-text">{actionTarget.branch}</span>
          </span>
        </label>
      </ConfirmDialog>
    )}
    </>
  );
}

function EditTaskModal({
  task,
  stages,
  onClose,
  onSaved,
}: {
  task: Task;
  stages: Stage[];
  onClose: () => void;
  onSaved: (updated: Task) => void;
}) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [stageId, setStageId] = useState(task.stageId);
  const [priority, setPriority] = useState<Priority>(task.priority);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.updateTask(task.id, {
        title: title.trim(),
        description: description.trim(),
        stageId,
        priority,
      });
      onSaved(updated);
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl border border-border bg-bg-elevated p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-base font-semibold tracking-tight">Edit task</h2>
        {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}

        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Title</span>
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            placeholder="e.g. Add OAuth login"
          />
        </label>
        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Description</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={6}
            className="mt-1 w-full resize-y rounded-lg border border-border bg-bg-panel px-3 py-2 font-mono text-sm outline-none focus:border-accent"
            placeholder="Task description…"
          />
          <span className="mt-1 block text-xs text-text-faint">
            Only affects new workspaces — existing sessions already got their first prompt.
          </span>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="mb-3 block">
            <span className="text-xs font-medium text-text-muted">Status (column)</span>
            <select
              value={stageId}
              onChange={(e) => setStageId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            >
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mb-3 block">
            <span className="text-xs font-medium text-text-muted">Priority</span>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as Priority)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIO[p].label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-1 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover disabled:opacity-50">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={busy || !title.trim()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

function CreateWorkspaceModal({
  projectId,
  defaultName,
  onClose,
  onCreate,
}: {
  projectId: string;
  defaultName: string;
  onClose: () => void;
  onCreate: (opts: { name?: string; mode?: "new" | "existing"; branch?: string; baseBranch?: string; agentType?: string }) => Promise<void>;
}) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [name, setName] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [baseBranch, setBaseBranch] = useState("");
  const [existingBranch, setExistingBranch] = useState("");
  const agentTypes = useAgentTypes();
  const [agentType, setAgentType] = useState("claude");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.branches(projectId)
      .then((b) => {
        setBranches(b);
        setExistingBranch((cur) => cur || b[0] || "");
      })
      .catch((e) => setError(e.message));
    // Pre-fill with the project's default agent — still just a starting point, changeable below.
    api.getProject(projectId).then((p) => setAgentType(p.defaultAgentType)).catch(() => {});
  }, [projectId]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (mode === "existing") {
        if (!existingBranch) throw new Error("select an existing branch");
        await onCreate({ mode: "existing", branch: existingBranch, name: name.trim() || undefined, agentType });
      } else {
        await onCreate({ mode: "new", name: name.trim() || undefined, baseBranch: baseBranch || undefined, agentType });
      }
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  const selectedAgent = agentTypes.find((a) => a.id === agentType);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl border border-border bg-bg-elevated p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-base font-semibold tracking-tight">New workspace</h2>
        {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}

        {/* segmented control: new / existing branch */}
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-border bg-bg p-1">
          {(["new", "existing"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                mode === m ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"
              }`}
            >
              {m === "new" ? "New branch" : "Existing branch"}
            </button>
          ))}
        </div>

        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Workspace name (optional)</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            placeholder={mode === "new" ? defaultName : existingBranch || "name"}
          />
          <span className="mt-1 block text-xs text-text-faint">
            {mode === "new" ? "Also used as the new branch name (slugified)." : "Just a display label for this workspace."}
          </span>
        </label>

        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Agent</span>
          <select
            value={agentType}
            onChange={(e) => setAgentType(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
          >
            {(agentTypes.length ? agentTypes : [{ id: "claude", label: "Claude Code", supportsResume: true }]).map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-text-faint">
            Its CLI must be installed and logged in on this machine.
            {selectedAgent && !selectedAgent.supportsResume && " Doesn't yet resume its own conversation after a server restart — each restart starts a fresh session."}
          </span>
        </label>

        {mode === "new" ? (
          <label className="mb-2 block">
            <span className="text-xs font-medium text-text-muted">Base branch (the new branch will fork from this)</span>
            <select
              value={baseBranch}
              onChange={(e) => setBaseBranch(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 font-mono text-sm outline-none focus:border-accent"
            >
              <option value="">(project default)</option>
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="mb-2 block">
            <span className="text-xs font-medium text-text-muted">Existing branch (continue work with its changes)</span>
            <select
              value={existingBranch}
              onChange={(e) => setExistingBranch(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 font-mono text-sm outline-none focus:border-accent"
            >
              {branches.length === 0 && <option value="">(no branches)</option>}
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
        )}

        <p className="mb-4 mt-1 text-xs text-text-faint">
          {mode === "new"
            ? "The worktree will be created on a new branch forked from the base branch."
            : "If the branch already has a worktree — you'll continue work in it. Otherwise a new worktree will be created on this branch with its existing changes."}
        </p>

        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover disabled:opacity-50">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={busy || (mode === "existing" && !existingBranch)}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? "Creating worktree…" : "Create workspace"}
          </button>
        </div>
      </div>
    </div>
  );
}

const AGENT_LABELS: Record<string, string> = {
  claude: "Claude Code",
  cursor: "Cursor",
  codex: "Codex",
  gemini: "Gemini CLI",
  aider: "Aider",
  opencode: "OpenCode",
  copilot: "GitHub Copilot CLI",
};

function WorkspaceMeta({ workspace }: { workspace: Workspace }) {
  const copy = (text: string) => navigator.clipboard?.writeText(text).catch(() => {});
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-border bg-bg-panel/40 px-4 py-2 text-xs">
      <div className="flex items-center gap-2">
        <span className="text-text-faint">agent</span>
        <span className="rounded-md bg-bg px-2 py-1 text-text">{AGENT_LABELS[workspace.agentType] || workspace.agentType}</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-text-faint">branch</span>
        <button
          onClick={() => copy(workspace.branch)}
          title="Copy branch name"
          className="group flex items-center gap-1.5 rounded-md bg-bg px-2 py-1 font-mono text-text hover:bg-bg-hover"
        >
          <BranchIcon />
          {workspace.branch}
          <CopyIcon />
        </button>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="text-text-faint">worktree</span>
        {workspace.worktreePath ? (
          <button
            onClick={() => copy(workspace.worktreePath!)}
            title="Copy worktree path"
            className="group flex min-w-0 items-center gap-1.5 rounded-md bg-bg px-2 py-1 font-mono text-text hover:bg-bg-hover"
          >
            <span className="truncate">{workspace.worktreePath}</span>
            <CopyIcon />
          </button>
        ) : (
          <span className="rounded-md bg-bg px-2 py-1 font-mono text-text-faint">removed from disk (archived)</span>
        )}
      </div>
    </div>
  );
}

function MenuIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function BranchIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent">
      <line x1="6" y1="3" x2="6" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-text-faint opacity-0 transition-opacity group-hover:opacity-100">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 text-sm ${active ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"}`}
    >
      {children}
    </button>
  );
}
