import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Project } from "../types.ts";
import { useTask } from "../useTask.ts";
import { DiffView } from "./DiffView.tsx";
import { Terminal } from "./Terminal.tsx";
import { CreateWorkspaceModal } from "./TaskDialogs.tsx";
import { useWorkspaceActions } from "./WorkspaceActions.tsx";
import { BranchIcon, CloseIcon, PlusIcon, agentLabel, copyText, formatDate, prioMeta, statusDot } from "../ui.tsx";

const DETAILS_KEY = "agent-board:task-details-open";

// Full-screen task (/workspaces/:id, or /tasks/:id/full before any workspace exists): the
// task's workspaces as tabs, the terminal/diff taking most of the screen, and the task's
// description in a collapsible right column.
export function TaskFullView({
  taskId,
  workspaceId,
  tab,
  project,
  onBack,
  onSelectWorkspace,
  onTab,
  onTaskChanged,
}: {
  taskId: string;
  workspaceId: string;
  tab: "terminal" | "diff";
  project: Project | null;
  onBack: () => void; // → the task page
  onSelectWorkspace: (id: string, opts?: { replace?: boolean }) => void;
  onTab: (tab: "terminal" | "diff") => void;
  onTaskChanged: () => void;
}) {
  const { task, stages, workspaces, reloadWorkspaces, error: loadError } = useTask(taskId);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(() => localStorage.getItem(DETAILS_KEY) !== "false" && window.innerWidth >= 1024);
  const [diffStat, setDiffStat] = useState<{ additions: number; deletions: number } | null>(null);
  const wsActions = useWorkspaceActions({
    onChanged: reloadWorkspaces,
    onError: setError,
    onDeleted: (w) => {
      const next = workspaces.find((x) => x.id !== w.id);
      if (w.id === workspaceId) next ? onSelectWorkspace(next.id, { replace: true }) : onBack();
    },
  });

  const sel = workspaces.find((w) => w.id === workspaceId) ?? null;

  // Selecting an active workspace starts/resumes its session so the terminal is live.
  const selActive = sel?.status === "active";
  useEffect(() => {
    if (selActive) api.startSession(workspaceId).then(reloadWorkspaces).catch(() => {});
  }, [workspaceId, selActive]);

  useEffect(() => {
    setDiffStat(null);
    if (!selActive) return;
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

  const toggleDetails = () =>
    setDetailsOpen((v) => {
      localStorage.setItem(DETAILS_KEY, String(!v));
      return !v;
    });

  if (loadError) return <div className="flex flex-1 items-center justify-center text-text-muted">Task not found (it may have been deleted).</div>;
  if (!task) return <div className="flex flex-1 items-center justify-center text-text-muted">Loading task…</div>;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* task header — back to the task page; the only other control toggles the description column */}
      <div className="flex flex-shrink-0 items-center gap-3 border-b border-border bg-bg-elevated px-3 py-2.5 sm:px-5">
        <button onClick={onBack} title="Back to task" className="-ml-1 h-[30px] flex-shrink-0 rounded-md px-2 text-sm text-text-muted hover:bg-bg-hover hover:text-text">
          ← Task
        </button>
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight">{task.title}</h1>
        <button
          onClick={toggleDetails}
          aria-pressed={detailsOpen}
          title={detailsOpen ? "Hide task description" : "Show task description"}
          className={`h-[30px] flex-shrink-0 rounded-md border px-3 text-sm ${detailsOpen ? "border-accent bg-accent/15 text-text" : "border-border-strong text-text-muted hover:text-text"}`}
        >
          Description
        </button>
      </div>
      {error && <div className="bg-status-exited/15 px-5 py-2 text-sm text-status-exited">{error}</div>}

      {/* workspace tabs */}
      <div role="tablist" aria-label="Workspaces" className="flex flex-shrink-0 items-end gap-0.5 overflow-x-auto border-b border-border bg-bg-elevated px-3 pt-2 sm:px-5">
        {workspaces.map((w) => {
          const active = w.id === workspaceId;
          return (
            <button
              key={w.id}
              role="tab"
              aria-selected={active}
              onClick={() => onSelectWorkspace(w.id)}
              className={`-mb-px flex h-[38px] flex-shrink-0 items-center gap-2 rounded-t-lg border px-3.5 text-sm ${
                active ? "border-border-strong border-b-bg bg-bg text-text" : "border-transparent text-text-muted hover:text-text"
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${statusDot(w.runtimeStatus)}`} />
              <span className="max-w-[220px] truncate">{w.name}</span>
              {w.runtimeStatus === "waiting-for-input" && <span className="text-[11px] text-status-waiting">waiting</span>}
              {w.status === "archived" && <span className="text-[11px] text-text-faint">archived</span>}
            </button>
          );
        })}
        <button onClick={() => setShowCreate(true)} aria-label="New workspace" title="New workspace" className="mb-1 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-bg-hover hover:text-text">
          <PlusIcon size={16} />
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {sel ? (
            <>
              <div className="flex flex-shrink-0 flex-wrap items-center gap-2.5 border-b border-border px-3 py-2 sm:px-4">
                <div className="flex gap-0.5 rounded-lg border border-border bg-bg-elevated p-0.5">
                  <SegButton active={tab === "terminal"} onClick={() => onTab("terminal")}>
                    Terminal
                  </SegButton>
                  <SegButton active={tab === "diff"} onClick={() => onTab("diff")}>
                    Diff
                    {diffStat && (
                      <span className="ml-1.5 font-mono text-[11px]">
                        <span className="text-status-running">+{diffStat.additions}</span> <span className="text-status-exited">−{diffStat.deletions}</span>
                      </span>
                    )}
                  </SegButton>
                </div>
                <span className="flex min-w-0 items-center gap-1.5 rounded-md bg-bg-elevated px-2 py-1 font-mono text-xs text-text-muted">
                  <BranchIcon className="text-accent-hover" />
                  <span className="truncate">{sel.branch}</span>
                </span>
                <span className="hidden font-mono text-xs text-text-faint md:inline">from {sel.baseBranch}</span>
                <span className="hidden text-xs text-text-faint md:inline">{agentLabel(sel.agentType)}</span>
                <div className="flex-1" />
                {wsActions.renderMenu(sel, {
                  className: "relative",
                  alwaysVisible: true,
                  extraItems: [
                    { label: "Copy branch name", onClick: () => copyText(sel.branch) },
                    ...(sel.worktreePath ? [{ label: "Copy worktree path", onClick: () => copyText(sel.worktreePath!) }] : []),
                  ],
                })}
              </div>
              <div className="min-h-0 flex-1">
                {sel.status === "archived" ? (
                  <div className="p-8 text-center text-text-muted">
                    Workspace archived (worktree removed from disk). Open its <b>⋮</b> menu and click <b>Resume</b> to recreate the worktree and session.
                  </div>
                ) : tab === "terminal" ? (
                  <Terminal key={sel.id} workspaceId={sel.id} />
                ) : (
                  <DiffView key={sel.id} workspaceId={sel.id} />
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-text-muted">
              {workspaces.length ? (
                "Loading workspace…"
              ) : (
                <>
                  <p>No workspaces yet — the worktree and agent session are created automatically.</p>
                  <button onClick={() => setShowCreate(true)} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover">
                    + New workspace
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* task context column — static on lg+, overlay on smaller screens */}
        {detailsOpen && (
          <aside
            aria-label="Task details"
            className="absolute inset-y-0 right-0 z-20 flex w-[min(380px,100%)] flex-col gap-4 overflow-y-auto border-l border-border bg-bg-elevated px-5 py-5 shadow-2xl lg:static lg:shadow-none"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-text-muted">Task</h2>
              <div className="flex items-center gap-1">
                <button onClick={toggleDetails} aria-label="Hide task description" className="rounded-md p-1 text-text-muted hover:bg-bg-hover hover:text-text lg:hidden">
                  <CloseIcon />
                </button>
              </div>
            </div>
            {task.description ? (
              <p className="whitespace-pre-wrap text-[14px] leading-[1.6] text-[#d4d4dc]">{task.description}</p>
            ) : (
              <p className="text-sm text-text-faint">No description.</p>
            )}
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-3.5 text-sm">
              <Meta label="Priority">{prioMeta(task.priority).label}</Meta>
              <Meta label="Status">{stages.find((s) => s.id === task.stageId)?.name ?? "—"}</Meta>
              <Meta label="Base branch">
                <span className="font-mono text-xs">{sel?.baseBranch ?? project?.defaultBranch ?? "—"}</span>
              </Meta>
              <Meta label="Created">{formatDate(task.createdAt)}</Meta>
            </div>
            <p className="text-xs leading-[18px] text-text-faint">Hide this column with “Description” to give the terminal the full width.</p>
          </aside>
        )}
      </div>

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
      {wsActions.dialogs}
    </div>
  );
}

function SegButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={`h-7 rounded-md px-3 text-sm ${active ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"}`}>
      {children}
    </button>
  );
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-text-faint">{label}</div>
      <div className="mt-0.5 truncate">{children}</div>
    </div>
  );
}
