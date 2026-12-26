import { useCallback, useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Priority } from "../types.ts";
import { useTask } from "../useTask.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { DiffView } from "./DiffView.tsx";
import { Terminal } from "./Terminal.tsx";
import { CreateWorkspaceModal, EditTaskModal } from "./TaskDialogs.tsx";
import { useWorkspaceActions } from "./WorkspaceActions.tsx";
import { BranchIcon, ChevronDownIcon, PRIORITIES, PlusIcon, STATUS_LABEL, agentLabel, copyText, prioMeta, statusDot, useEscape } from "../ui.tsx";

const DESC_KEY = "agent-board:task-description-open";

// The one task screen (/tasks/:id, /workspaces/:id[/diff]) — compact by design:
//   row 1  ← Board · title · status · priority · Edit · Delete
//   row 2  description (collapsed to one line, expandable)
//   row 3  workspace tabs · "+ New workspace" · Terminal/Diff · branch · ⋯
//   rest   terminal / diff
export function TaskScreen({
  taskId,
  workspaceId,
  tab,
  onBoard,
  onSelectWorkspace,
  onTab,
  onTaskChanged,
}: {
  taskId: string;
  workspaceId: string | null;
  tab: "terminal" | "diff";
  onBoard: () => void;
  onSelectWorkspace: (id: string, opts?: { replace?: boolean }) => void;
  onTab: (tab: "terminal" | "diff") => void;
  onTaskChanged: () => void;
}) {
  const { task, setTask, stages, workspaces, reloadWorkspaces, error: loadError } = useTask(taskId);
  const [error, setError] = useState<string | null>(null);
  const [showEdit, setShowEdit] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteBranches, setDeleteBranches] = useState(false);
  const [descOpen, setDescOpen] = useState(() => localStorage.getItem(DESC_KEY) === "true");
  const [diffStat, setDiffStat] = useState<{ additions: number; deletions: number } | null>(null);
  const wsActions = useWorkspaceActions({
    onChanged: reloadWorkspaces,
    onError: setError,
    onDeleted: (w) => {
      if (w.id !== workspaceId) return;
      const next = workspaces.find((x) => x.id !== w.id);
      if (next) onSelectWorkspace(next.id, { replace: true });
    },
  });

  const anyDialog = showEdit || showCreate || showDelete || !!wsActions.dialogs;
  useEscape(useCallback(onBoard, [onBoard]), !anyDialog);

  const sel = workspaces.find((w) => w.id === workspaceId) ?? null;
  const selActive = sel?.status === "active";

  // No workspace chosen yet (/tasks/:id) → open the primary / first active one.
  useEffect(() => {
    if (workspaceId || !workspaces.length) return;
    const w = workspaces.find((x) => x.isPrimary && x.status === "active") ?? workspaces.find((x) => x.status === "active") ?? workspaces[0];
    onSelectWorkspace(w.id, { replace: true });
  }, [workspaceId, workspaces.length]);

  // Selecting an active workspace starts/resumes its session so the terminal is live.
  useEffect(() => {
    if (workspaceId && selActive) api.startSession(workspaceId).then(reloadWorkspaces).catch(() => {});
  }, [workspaceId, selActive]);

  useEffect(() => {
    setDiffStat(null);
    if (!workspaceId || !selActive) return;
    let cancelled = false;
    api
      .diff(workspaceId)
      .then((files) => {
        if (!cancelled) setDiffStat({ additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0) });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [workspaceId, selActive, tab]);

  const update = async (patch: { stageId?: string; priority?: Priority }) => {
    if (!task) return;
    setError(null);
    try {
      setTask(await api.updateTask(task.id, patch));
      onTaskChanged();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const toggleDesc = () =>
    setDescOpen((v) => {
      localStorage.setItem(DESC_KEY, String(!v));
      return !v;
    });

  if (loadError) return <div className="flex flex-1 items-center justify-center text-text-muted">Task not found (it may have been deleted).</div>;
  if (!task) return <div className="flex flex-1 items-center justify-center text-text-muted">Loading task…</div>;

  const pm = prioMeta(task.priority);
  const selectCls =
    "h-7 rounded-md border border-border bg-bg-panel px-1.5 text-xs text-text outline-none hover:border-border-strong focus:border-accent";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* row 1: task header */}
      <div className="flex flex-shrink-0 items-center gap-2 border-b border-border bg-bg-elevated px-2 py-1.5 sm:px-3">
        <button onClick={onBoard} title="Back to board (Esc)" className="h-7 flex-shrink-0 rounded-md px-2 text-sm text-text-muted hover:bg-bg-hover hover:text-text">
          ←<span className="hidden sm:inline"> Board</span>
        </button>
        <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-tight">{task.title}</h1>
        <select value={task.stageId} onChange={(e) => update({ stageId: e.target.value })} aria-label="Status" className={selectCls}>
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <label className="relative hidden flex-shrink-0 items-center sm:flex">
          <span className={`pointer-events-none absolute left-2 h-1.5 w-1.5 rounded-sm ${pm.color}`} />
          <select value={task.priority} onChange={(e) => update({ priority: e.target.value as Priority })} aria-label="Priority" className={`${selectCls} pl-5`}>
            {PRIORITIES.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <button onClick={() => setShowEdit(true)} className="h-7 flex-shrink-0 rounded-md px-2 text-xs text-text-muted hover:bg-bg-hover hover:text-text">
          Edit
        </button>
        <button
          onClick={() => {
            setDeleteBranches(false);
            setShowDelete(true);
          }}
          className="h-7 flex-shrink-0 rounded-md px-2 text-xs text-status-exited/80 hover:bg-status-exited/10 hover:text-status-exited"
        >
          Delete
        </button>
      </div>

      {/* row 2: description, one line until expanded */}
      <button
        onClick={toggleDesc}
        aria-expanded={descOpen}
        title={descOpen ? "Collapse description" : "Expand description"}
        className="group flex flex-shrink-0 items-start gap-2 border-b border-border bg-bg-elevated px-3 py-1.5 text-left hover:bg-bg-panel sm:px-4"
      >
        <ChevronDownIcon size={13} className={`mt-[3px] flex-shrink-0 text-text-faint transition-transform ${descOpen ? "" : "-rotate-90"}`} />
        {task.description ? (
          <span
            className={`min-w-0 flex-1 text-[13px] leading-5 text-text-muted group-hover:text-text ${
              descOpen ? "max-h-[30vh] overflow-y-auto whitespace-pre-wrap" : "truncate"
            }`}
          >
            {task.description}
          </span>
        ) : (
          <span className="flex-1 text-[13px] leading-5 text-text-faint">No description — use Edit to add one (it becomes the agent's first prompt).</span>
        )}
      </button>
      {error && <div className="flex-shrink-0 bg-status-exited/15 px-4 py-1.5 text-sm text-status-exited">{error}</div>}

      {/* row 3: workspace tabs + workspace toolbar */}
      <div className="flex flex-shrink-0 items-center gap-1 border-b border-border px-2 sm:px-3">
        <div role="tablist" aria-label="Workspaces" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto py-1">
          {workspaces.map((w) => {
            const active = w.id === workspaceId;
            return (
              <button
                key={w.id}
                role="tab"
                aria-selected={active}
                onClick={() => onSelectWorkspace(w.id)}
                title={`${w.branch} · ${agentLabel(w.agentType)} · ${STATUS_LABEL[w.runtimeStatus]}`}
                className={`flex h-7 flex-shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[13px] transition-colors ${
                  active ? "bg-bg-hover text-text" : "text-text-muted hover:bg-bg-panel hover:text-text"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${statusDot(w.runtimeStatus)}`} />
                <span className="max-w-[200px] truncate">{w.name}</span>
                {w.runtimeStatus === "waiting-for-input" && <span className="text-[11px] text-status-waiting">waiting</span>}
                {w.status === "archived" && <span className="text-[11px] text-text-faint">archived</span>}
              </button>
            );
          })}
          {workspaces.length > 0 && (
          <button
            onClick={() => setShowCreate(true)}
            title="New workspace — a new branch + worktree with its own agent session"
            className="flex h-7 flex-shrink-0 items-center gap-1 rounded-md px-2 text-[13px] text-text-muted hover:bg-bg-panel hover:text-text"
          >
            <PlusIcon size={13} />
            <span className="hidden md:inline">New workspace</span>
          </button>
          )}
        </div>

        {sel && (
          <div className="flex flex-shrink-0 items-center gap-1.5 py-1">
            <span className="hidden min-w-0 max-w-[260px] items-center gap-1 truncate font-mono text-[11px] text-text-faint lg:flex" title={`from ${sel.baseBranch}`}>
              <BranchIcon size={11} className="flex-shrink-0 text-accent-hover" />
              <span className="truncate">{sel.branch}</span>
            </span>
            <div className="flex rounded-md border border-border p-px">
              <SegButton active={tab === "terminal"} onClick={() => onTab("terminal")}>
                Terminal
              </SegButton>
              <SegButton active={tab === "diff"} onClick={() => onTab("diff")}>
                Diff
                {diffStat && (diffStat.additions > 0 || diffStat.deletions > 0) && (
                  <span className="ml-1 font-mono text-[11px]">
                    <span className="text-status-running">+{diffStat.additions}</span> <span className="text-status-exited">−{diffStat.deletions}</span>
                  </span>
                )}
              </SegButton>
            </div>
            {wsActions.renderMenu(sel, {
              className: "relative",
              alwaysVisible: true,
              extraItems: [
                { label: "Copy branch name", onClick: () => copyText(sel.branch) },
                ...(sel.worktreePath ? [{ label: "Copy worktree path", onClick: () => copyText(sel.worktreePath!) }] : []),
              ],
            })}
          </div>
        )}
      </div>

      {/* rest: terminal / diff */}
      <div className="min-h-0 flex-1">
        {sel ? (
          sel.status === "archived" ? (
            <div className="p-8 text-center text-text-muted">
              Workspace archived (worktree removed from disk). Open its <b>⋮</b> menu and click <b>Resume</b> to recreate the worktree and session.
            </div>
          ) : tab === "terminal" ? (
            <Terminal key={sel.id} workspaceId={sel.id} />
          ) : (
            <DiffView key={sel.id} workspaceId={sel.id} />
          )
        ) : workspaces.length ? (
          <div className="flex h-full items-center justify-center text-text-muted">Loading workspace…</div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-text-muted">
            <p>No workspaces yet. A workspace is a branch + worktree with its own agent session, started with the description as the first prompt.</p>
            <button onClick={() => setShowCreate(true)} className="rounded-lg bg-accent px-4 py-2 font-medium text-white hover:bg-accent-hover">
              + New workspace
            </button>
          </div>
        )}
      </div>

      {showEdit && (
        <EditTaskModal
          task={task}
          stages={stages}
          onClose={() => setShowEdit(false)}
          onSaved={(updated) => {
            setTask(updated);
            setShowEdit(false);
            onTaskChanged();
          }}
        />
      )}
      {showCreate && (
        <CreateWorkspaceModal
          projectId={task.projectId}
          defaultName={task.title}
          onClose={() => setShowCreate(false)}
          onCreate={async (opts) => {
            const w = await api.createWorkspace(task.id, opts);
            await reloadWorkspaces();
            setShowCreate(false);
            onTaskChanged();
            onSelectWorkspace(w.id);
          }}
        />
      )}
      {showDelete && (
        <ConfirmDialog
          danger
          title={`Delete task "${task.title}"?`}
          body={
            <>
              This will cascade-delete the task and its {workspaces.length} workspace{workspaces.length === 1 ? "" : "s"} — including their worktrees on disk and their agent
              conversation history (terminal logs + agent sessions). This action cannot be undone.
            </>
          }
          confirmLabel="Delete task"
          onCancel={() => setShowDelete(false)}
          onConfirm={async () => {
            await api.deleteTask(task.id, deleteBranches);
            onTaskChanged();
            onBoard();
          }}
        >
          {workspaces.length > 0 && (
            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
              <input type="checkbox" checked={deleteBranches} onChange={(e) => setDeleteBranches(e.target.checked)} className="h-4 w-4 accent-status-exited" />
              <span>Also delete all workspace branches</span>
            </label>
          )}
        </ConfirmDialog>
      )}
      {wsActions.dialogs}
    </div>
  );
}

function SegButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={`h-6 rounded px-2.5 text-xs ${active ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"}`}>
      {children}
    </button>
  );
}
