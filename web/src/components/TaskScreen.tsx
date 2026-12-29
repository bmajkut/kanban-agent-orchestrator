import { useCallback, useEffect, useState } from "react";
import { api } from "../api.ts";
import { navigate } from "../router.ts";
import { notifyChanged } from "../store.ts";
import type { Priority, Project, Task, Workspace } from "../types.ts";
import { useTask } from "../useTask.ts";
import { Activity } from "../team/Activity.tsx";
import { TaskCycle } from "../team/Decision.tsx";
import { TakeOver } from "../team/TakeOver.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { DiffView } from "./DiffView.tsx";
import { CreateWorkspaceModal, EditTaskModal } from "./TaskDialogs.tsx";
import { useWorkspaceActions } from "./WorkspaceActions.tsx";
import { WorkspaceActionsMenu } from "./WorkspaceActionsMenu.tsx";
import { WorkspacePanel } from "./WorkspacePanel.tsx";
import { CloseIcon, PRIORITIES, PlusIcon, STATUS_LABEL, agentLabel, copyText, formatDate, prioMeta, statusDot, useEscape } from "../ui.tsx";

const DETAILS_KEY = "agent-board:task-details-open";

const wsWhere = (w: Workspace) => (w.kind === "scratch" ? "no git" : w.kind === "detached" ? `${w.branch} (no branch)` : w.branch);

// The one task screen (/tasks/:id, /workspaces/:id[/diff]):
//   one bar  ← Board · task title · workspace tabs · + · Terminal/Diff · ⋮ · Task details
//   rest     the selected workspace: status strip, terminal / diff, prompt box
// "Task details" (or a click on the title) slides a panel over the workspace from the right:
// status, priority, the description and the workspace list, each list scrolling on its own so
// the panel always fits the window. The panel overlays the terminal — the PTY is not resized.
// Selecting a workspace never starts its agent; the workspace panel offers that.
export function TaskScreen({
  taskId,
  workspaceId,
  tab,
  project,
  onBoard,
  onSelectWorkspace,
  onTab,
  onTaskChanged,
}: {
  taskId: string;
  workspaceId: string | null;
  tab: "terminal" | "diff";
  project: Project | null;
  onBoard: () => void;
  onSelectWorkspace: (id: string, opts?: { replace?: boolean }) => void;
  onTab: (tab: "terminal" | "diff") => void;
  onTaskChanged: () => void;
}) {
  const { task, setTask, stages, workspaces, reloadWorkspaces, error: loadError } = useTask(taskId);
  const actions = useWorkspaceActions();
  const [error, setError] = useState<string | null>(null);
  const [showEdit, setShowEdit] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteBranches, setDeleteBranches] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(() => localStorage.getItem(DETAILS_KEY) === "true");
  const [diffStat, setDiffStat] = useState<{ additions: number; deletions: number } | null>(null);

  function toggleDetails(next?: boolean) {
    setDetailsOpen((v) => {
      const open = next ?? !v;
      localStorage.setItem(DETAILS_KEY, String(open));
      return open;
    });
  }

  const anyDialog = showEdit || showCreate || showDelete;
  // Esc (outside the terminal): close the details panel first, then back to the board.
  useEscape(
    useCallback(() => (detailsOpen ? toggleDetails(false) : onBoard()), [detailsOpen, onBoard]),
    !anyDialog,
  );

  const sel = workspaces.find((w) => w.id === workspaceId) ?? null;
  const selActive = sel?.status === "active";
  const selGit = !!sel && sel.kind !== "scratch";
  // A team agent's workspace is a read-only preview until the user takes it over.
  const selPreview = !!sel?.agentId && !sel.takenOver;

  // No workspace chosen yet (/tasks/:id) → open the primary / first active one.
  useEffect(() => {
    if (workspaceId || !workspaces.length) return;
    const w = workspaces.find((x) => x.isPrimary && x.status === "active") ?? workspaces.find((x) => x.status === "active") ?? workspaces.find((x) => x.isPrimary) ?? workspaces[0];
    onSelectWorkspace(w.id, { replace: true });
  }, [workspaceId, workspaces.length]);

  useEffect(() => {
    setDiffStat(null);
    if (!workspaceId || !selActive || !selGit) return;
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
  }, [workspaceId, selActive, selGit, tab]);

  // Finishing a task (moving it into the last column) offers to archive its workspaces.
  const afterSave = (updated: Task, previousStageId: string) => {
    setTask(updated);
    onTaskChanged();
    notifyChanged();
    const last = stages[stages.length - 1];
    const active = workspaces.filter((w) => w.status === "active");
    if (last && updated.stageId === last.id && previousStageId !== last.id && active.length) {
      actions.archiveMany(`"${updated.title}" is done — archive its workspace${active.length > 1 ? "s" : ""}?`, active);
    }
  };

  const update = async (patch: { stageId?: string; priority?: Priority }) => {
    if (!task) return;
    setError(null);
    try {
      afterSave(await api.updateTask(task.id, patch), task.stageId);
    } catch (e: any) {
      setError(e.message);
    }
  };

  // The selected workspace was deleted → the next one, or the task without a workspace.
  const afterDelete = (id: string) => {
    if (id !== workspaceId) return;
    const next = workspaces.find((x) => x.id !== id);
    if (next) onSelectWorkspace(next.id, { replace: true });
    else navigate(`/tasks/${taskId}`, { replace: true });
  };

  if (loadError) return <div className="flex flex-1 items-center justify-center text-text-muted">Task not found (it may have been deleted).</div>;
  if (!task) return <div className="flex flex-1 items-center justify-center text-text-muted">Loading task…</div>;

  const pm = prioMeta(task.priority);
  const selectCls =
    "h-7 rounded-md border border-border bg-bg-panel px-1.5 text-xs text-text outline-none hover:border-border-strong focus:border-accent";

  const deleteTask = () => {
    setDeleteBranches(false);
    setShowDelete(true);
  };
  const sectionTitle = "text-[11px] font-semibold uppercase tracking-wider text-text-faint";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* the one bar: back · title · workspace tabs · Terminal/Diff · ⋮ · Task details */}
      <div className="flex flex-shrink-0 items-center gap-1.5 border-b border-border bg-bg-elevated px-2 py-1 sm:px-3">
        <button onClick={onBoard} title="Back to board (Esc)" className="h-7 flex-shrink-0 rounded-md px-2 text-sm text-text-muted hover:bg-bg-hover hover:text-text">
          ←<span className="hidden sm:inline"> Board</span>
        </button>
        <button
          onClick={() => toggleDetails()}
          title="Show task details"
          className="h-7 min-w-0 max-w-[40%] flex-shrink rounded-md px-2 text-left text-[14px] font-semibold tracking-tight hover:bg-bg-hover sm:max-w-[320px]"
        >
          <span className="block truncate">{task.title}</span>
        </button>
        <span className="mx-1 hidden h-[18px] w-px flex-shrink-0 bg-border-strong sm:block" />
        <div role="tablist" aria-label="Workspaces" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {workspaces.map((w) => {
            const active = w.id === workspaceId;
            return (
              <button
                key={w.id}
                role="tab"
                aria-selected={active}
                onClick={() => onSelectWorkspace(w.id)}
                title={`${wsWhere(w)} · ${agentLabel(w.agentType)} · ${STATUS_LABEL[w.runtimeStatus]}`}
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
              disabled={!project}
              title={project?.hasRepo === false ? "New workspace — a folder with its own agent session" : "New workspace — a new branch + worktree with its own agent session"}
              aria-label="New workspace"
              className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-bg-panel hover:text-text disabled:opacity-40"
            >
              <PlusIcon size={14} />
            </button>
          )}
        </div>

        {sel && (
          <>
            <TakeOver
              workspace={sel}
              onDone={async () => {
                notifyChanged();
                await reloadWorkspaces();
                // The user asked to continue the agent's conversation — open it right away.
                actions.start(sel);
              }}
            />
            <div className="flex flex-shrink-0 rounded-md border border-border p-px">
              <SegButton active={tab === "terminal" || !selGit} onClick={() => onTab("terminal")}>
                {selPreview ? "Activity" : "Terminal"}
              </SegButton>
              {selGit && (
                <SegButton active={tab === "diff"} onClick={() => onTab("diff")}>
                  Diff
                  {diffStat && (diffStat.additions > 0 || diffStat.deletions > 0) && (
                    <span className="ml-1 hidden font-mono text-[11px] sm:inline">
                      <span className="text-status-running">+{diffStat.additions}</span> <span className="text-status-exited">−{diffStat.deletions}</span>
                    </span>
                  )}
                </SegButton>
              )}
            </div>
            <WorkspaceActionsMenu
              key={sel.id}
              workspace={sel}
              className="relative flex-shrink-0"
              alwaysVisible
              onDeleted={() => afterDelete(sel.id)}
              extraItems={[
                ...(selGit ? [{ label: "Copy branch name", onClick: () => copyText(sel.branch) }] : []),
                ...(sel.worktreePath ? [{ label: "Copy folder path", onClick: () => copyText(sel.worktreePath!) }] : []),
              ]}
            />
          </>
        )}
        <button
          onClick={() => toggleDetails()}
          aria-pressed={detailsOpen}
          aria-controls="task-details"
          title="Task details"
          className={`flex h-7 flex-shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors ${
            detailsOpen ? "border-accent bg-accent/20 text-text" : "border-border-strong text-text-muted hover:bg-bg-hover hover:text-text"
          }`}
        >
          <PanelIcon />
          <span className="hidden md:inline">Task details</span>
        </button>
      </div>
      <TaskCycle taskId={task.id} />
      {error && <div className="flex-shrink-0 bg-status-exited/15 px-4 py-1.5 text-sm text-status-exited">{error}</div>}

      <div className="relative min-h-0 flex-1">
        {/* the selected workspace on the full area */}
        <div className="absolute inset-0">
          {sel ? (
            selPreview ? (
              sel.status === "archived" && tab === "diff" ? (
                <div className="p-8 text-center text-text-muted">
                  Workspace archived (worktree removed from disk). Open its <b>⋮</b> menu and click <b>Resume</b> to recreate the worktree.
                </div>
              ) : tab === "terminal" || !selGit ? (
                <Activity key={sel.id} workspaceId={sel.id} ask />
              ) : (
                <DiffView key={sel.id} workspaceId={sel.id} />
              )
            ) : (
              <WorkspacePanel key={sel.id} workspace={sel} tab={tab} onTab={onTab} />
            )
          ) : workspaces.length ? (
            <div className="flex h-full items-center justify-center text-text-muted">Loading workspace…</div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-text-muted">
              <p className="max-w-md">
                No workspaces yet. A workspace gives an agent its own {project?.hasRepo === false ? "folder" : "branch and worktree"} for this task — the
                description becomes its first prompt.
              </p>
              <button
                onClick={() => setShowCreate(true)}
                disabled={!project}
                className="rounded-lg bg-accent px-4 py-2 font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                + New workspace
              </button>
            </div>
          )}
        </div>

        {/* slide-out task details: fixed head and foot, description and workspaces scroll separately */}
        <aside
          id="task-details"
          aria-label="Task details"
          aria-hidden={!detailsOpen}
          className={`absolute inset-y-0 right-0 z-10 flex w-full flex-col border-l border-border-strong bg-bg-elevated shadow-[-24px_0_48px_rgba(0,0,0,.55)] transition-[transform,visibility] duration-200 sm:w-[440px] ${
            detailsOpen ? "visible translate-x-0" : "invisible translate-x-full"
          }`}
        >
          <div className="flex flex-shrink-0 items-center gap-2 border-b border-border py-2 pl-[18px] pr-2">
            <span className={sectionTitle}>Task details</span>
            <div className="flex-1" />
            <button onClick={() => setShowEdit(true)} className="h-[26px] rounded-md px-2 text-xs text-text-muted hover:bg-bg-hover hover:text-text">
              Edit
            </button>
            <button onClick={deleteTask} className="h-[26px] rounded-md px-2 text-xs text-status-exited/80 hover:bg-status-exited/10 hover:text-status-exited">
              Delete
            </button>
            <button
              onClick={() => toggleDetails(false)}
              aria-label="Close task details"
              title="Close (Esc)"
              className="flex h-7 w-7 items-center justify-center rounded-md text-text-muted hover:bg-bg-hover hover:text-text"
            >
              <CloseIcon size={15} />
            </button>
          </div>

          <div className="flex flex-shrink-0 flex-col gap-2.5 border-b border-border px-[18px] pb-3 pt-3.5">
            <h2 className="text-[17px] font-semibold leading-snug">{task.title}</h2>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[11px] text-text-faint">
                Status
                <select value={task.stageId} onChange={(e) => update({ stageId: e.target.value })} className={selectCls}>
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-text-faint">
                Priority
                <span className="relative flex items-center">
                  <span className={`pointer-events-none absolute left-2.5 h-1.5 w-1.5 rounded-sm ${pm.color}`} />
                  <select value={task.priority} onChange={(e) => update({ priority: e.target.value as Priority })} className={`${selectCls} w-full pl-6`}>
                    {PRIORITIES.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </span>
              </label>
            </div>
          </div>

          <section aria-label="Description" className="flex min-h-[120px] flex-[3_1_0] flex-col border-b border-border">
            <div className={`flex-shrink-0 px-[18px] pb-1.5 pt-2.5 ${sectionTitle}`}>Description</div>
            <div tabIndex={0} className="min-h-0 flex-1 overflow-y-auto px-[18px] pb-3 outline-none">
              {task.description ? (
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-text">{task.description}</p>
              ) : (
                <p className="text-sm text-text-faint">No description — use Edit to add one (it becomes the agent's first prompt).</p>
              )}
            </div>
          </section>

          <section aria-label="Workspaces" className="flex min-h-[120px] flex-[2_1_0] flex-col border-b border-border">
            <div className="flex flex-shrink-0 items-center gap-1.5 pb-1.5 pl-[18px] pr-3 pt-2.5">
              <span className={sectionTitle}>Workspaces</span>
              <span className="text-[11px] text-text-faint">{workspaces.length}</span>
              <div className="flex-1" />
              <button
                onClick={() => setShowCreate(true)}
                disabled={!project}
                className="flex h-6 items-center gap-1 rounded-md px-2 text-xs text-text-muted hover:bg-bg-hover hover:text-text disabled:opacity-40"
              >
                <PlusIcon size={12} /> New
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2">
              {workspaces.map((w) => (
                <button
                  key={w.id}
                  onClick={() => onSelectWorkspace(w.id)}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-[7px] text-left hover:bg-bg-hover ${w.id === workspaceId ? "bg-bg-hover" : ""}`}
                >
                  <span className={`h-2 w-2 flex-shrink-0 rounded-full ${statusDot(w.runtimeStatus)}`} />
                  <span className="flex min-w-0 flex-1 flex-col gap-px">
                    <span className="truncate text-[13px]">{w.name}</span>
                    <span className="truncate font-mono text-[11px] text-text-faint">
                      {wsWhere(w)} · {agentLabel(w.agentType)}
                    </span>
                  </span>
                  <span className="flex-shrink-0 text-[11px] text-text-faint">{w.status === "archived" ? "archived" : STATUS_LABEL[w.runtimeStatus]}</span>
                </button>
              ))}
              {workspaces.length === 0 && <p className="px-2 py-2 text-sm text-text-faint">None yet.</p>}
            </div>
          </section>

          <div className="flex flex-shrink-0 flex-wrap gap-x-5 gap-y-1 px-[18px] py-2.5 text-xs text-text-faint">
            {sel && sel.kind !== "scratch" && (
              <span>
                Base <span className="font-mono text-text-muted">{sel.baseBranch}</span>
              </span>
            )}
            <span>
              Created <span className="text-text-muted">{formatDate(task.createdAt)}</span>
            </span>
          </div>
        </aside>
      </div>

      {showEdit && (
        <EditTaskModal
          task={task}
          stages={stages}
          onClose={() => setShowEdit(false)}
          onSaved={(updated) => {
            setShowEdit(false);
            afterSave(updated, task.stageId);
          }}
        />
      )}
      {showCreate && project && (
        <CreateWorkspaceModal
          task={task}
          project={project}
          onClose={() => setShowCreate(false)}
          onCreated={async (w) => {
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
              This will cascade-delete the task and its {workspaces.length} workspace{workspaces.length === 1 ? "" : "s"} — including their folders on disk and their agent
              conversation history (terminal logs + agent sessions). This action cannot be undone.
            </>
          }
          confirmLabel="Delete task"
          onCancel={() => setShowDelete(false)}
          onConfirm={async () => {
            try {
              await api.deleteTask(task.id, deleteBranches);
            } catch (e: any) {
              setShowDelete(false);
              setError(e.message);
              return;
            }
            notifyChanged();
            onTaskChanged();
            onBoard();
          }}
        >
          {workspaces.some((w) => w.kind === "worktree") && (
            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
              <input type="checkbox" checked={deleteBranches} onChange={(e) => setDeleteBranches(e.target.checked)} className="h-4 w-4 accent-status-exited" />
              <span>Also delete all workspace branches</span>
            </label>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}

const PanelIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M15 4v16" />
  </svg>
);

function SegButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={`h-6 rounded px-2.5 text-xs ${active ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"}`}>
      {children}
    </button>
  );
}
