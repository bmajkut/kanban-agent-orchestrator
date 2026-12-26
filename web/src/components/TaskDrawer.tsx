import { useCallback, useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Priority, Project, Workspace } from "../types.ts";
import { useTask } from "../useTask.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { CreateWorkspaceModal, EditTaskModal } from "./TaskDialogs.tsx";
import { useWorkspaceActions } from "./WorkspaceActions.tsx";
import {
  CloseIcon,
  DiffStat,
  ExpandIcon,
  PRIORITIES,
  PriorityChip,
  STATUS_LABEL,
  STATUS_TEXT,
  agentLabel,
  copyText,
  formatDate,
  statusDot,
  useEscape,
} from "../ui.tsx";

export type OpenFull = (opts: { workspaceId?: string; tab?: "terminal" | "diff" }) => void;

// Wide task panel sliding in over the board (/tasks/:id): readable description, metadata in its
// own column, and the task's workspaces with status, agent, branch and diff size.
export function TaskDrawer({
  taskId,
  project,
  onClose,
  onOpenFull,
  onTaskChanged,
}: {
  taskId: string;
  project: Project | null;
  onClose: () => void;
  onOpenFull: OpenFull;
  onTaskChanged: () => void;
}) {
  const { task, setTask, stages, workspaces, reloadWorkspaces, error: loadError } = useTask(taskId);
  const [error, setError] = useState<string | null>(null);
  const [showEdit, setShowEdit] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteBranches, setDeleteBranches] = useState(false);
  const [copied, setCopied] = useState(false);
  const [diffs, setDiffs] = useState<Record<string, { additions: number; deletions: number }>>({});
  const wsActions = useWorkspaceActions({ onChanged: reloadWorkspaces, onError: setError });

  const anyDialog = showEdit || showCreate || showDelete || !!wsActions.dialogs;
  useEscape(useCallback(onClose, [onClose]), !anyDialog);

  // Diff size per active workspace — fetched once per set of workspaces, not on every poll.
  const activeIds = workspaces.filter((w) => w.status === "active").map((w) => w.id).join(",");
  useEffect(() => {
    if (!activeIds) return;
    let cancelled = false;
    for (const id of activeIds.split(",")) {
      api
        .diff(id)
        .then((files) => {
          if (cancelled) return;
          const additions = files.reduce((n, f) => n + f.additions, 0);
          const deletions = files.reduce((n, f) => n + f.deletions, 0);
          setDiffs((d) => ({ ...d, [id]: { additions, deletions } }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [activeIds]);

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

  const openPrimary = () => {
    const w = workspaces.find((x) => x.isPrimary && x.status === "active") ?? workspaces.find((x) => x.status === "active") ?? workspaces[0];
    if (w) onOpenFull({ workspaceId: w.id });
    else setShowCreate(true);
  };

  const stage = stages.find((s) => s.id === task?.stageId);
  const attention: Workspace | undefined =
    workspaces.find((w) => w.runtimeStatus === "waiting-for-input") ?? workspaces.find((w) => w.runtimeStatus === "running");

  return (
    <>
      <div className="absolute inset-0 z-20 bg-black/50" onClick={onClose} />
      <aside
        aria-label="Task details"
        className="absolute inset-y-0 right-0 z-30 flex w-full flex-col border-l border-border-strong bg-bg-elevated shadow-[-30px_0_60px_rgba(0,0,0,0.5)] md:w-[76%] md:min-w-[720px] lg:min-w-[960px]"
      >
        <div className="flex h-12 flex-shrink-0 items-center gap-2 border-b border-border pl-4 pr-2 text-sm text-text-muted sm:pl-6">
          <span className="truncate">{project?.name}</span>
          {stage && (
            <>
              <span aria-hidden="true">›</span>
              <span className="truncate">{stage.name}</span>
            </>
          )}
          <div className="flex-1" />
          <button
            onClick={() => {
              copyText(location.href);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="hidden h-[30px] rounded-md px-2.5 hover:bg-bg-hover hover:text-text sm:block"
          >
            {copied ? "Copied" : "Copy link"}
          </button>
          <IconButton label="Open full screen" onClick={() => onOpenFull({})}>
            <ExpandIcon />
          </IconButton>
          <IconButton label="Close" onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </div>

        {loadError ? (
          <div className="p-8 text-center text-text-muted">Task not found (it may have been deleted).</div>
        ) : !task ? (
          <div className="p-8 text-center text-text-muted">Loading task…</div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto px-4 py-6 sm:px-8 sm:py-7 lg:flex-row lg:gap-10">
            {/* main column */}
            <div className="flex min-w-0 flex-1 flex-col gap-7">
              {error && <div className="rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}
              <div>
                <h1 className="text-[26px] font-semibold leading-8 tracking-tight">{task.title}</h1>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <PriorityChip priority={task.priority} />
                  {attention && (
                    <span className={`inline-flex items-center gap-1.5 rounded-md bg-bg-panel px-2 py-0.5 text-xs ${STATUS_TEXT[attention.runtimeStatus]}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${statusDot(attention.runtimeStatus)}`} />
                      Agent {STATUS_LABEL[attention.runtimeStatus]}
                    </span>
                  )}
                </div>
              </div>

              <section aria-label="Description" className="max-w-[72ch]">
                {task.description ? (
                  <p className="whitespace-pre-wrap text-[15px] leading-[1.65] text-[#d4d4dc]">{task.description}</p>
                ) : (
                  <p className="text-[15px] text-text-faint">
                    No description.{" "}
                    <button onClick={() => setShowEdit(true)} className="text-accent-hover hover:underline">
                      Add one
                    </button>
                  </p>
                )}
              </section>

              <section aria-label="Workspaces">
                <div className="mb-2.5 flex items-center gap-2.5">
                  <h2 className="text-sm font-semibold">Workspaces</h2>
                  <span className="rounded-md bg-bg-panel px-1.5 py-0.5 text-xs text-text-muted">{workspaces.length}</span>
                  <button
                    onClick={() => setShowCreate(true)}
                    className="ml-auto h-8 rounded-lg border border-border-strong px-3 text-sm hover:bg-bg-hover"
                  >
                    + New workspace
                  </button>
                </div>
                {workspaces.length === 0 ? (
                  <p className="rounded-[10px] border border-dashed border-border px-4 py-5 text-sm text-text-muted">
                    No workspaces yet — create one and the worktree + agent session start automatically, with the description as the first prompt.
                  </p>
                ) : (
                  <div className="rounded-[10px] border border-border">
                    {workspaces.map((w, i) => {
                      const d = diffs[w.id];
                      return (
                        <div key={w.id} className={`flex items-center gap-3 bg-bg-panel px-4 py-3.5 first:rounded-t-[10px] last:rounded-b-[10px] ${i ? "border-t border-border" : ""}`}>
                          <span className={`h-[9px] w-[9px] flex-shrink-0 rounded-full ${statusDot(w.runtimeStatus)}`} />
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="text-[14px] font-medium">{w.name}</span>
                              <span className={`text-xs ${STATUS_TEXT[w.runtimeStatus]}`}>{STATUS_LABEL[w.runtimeStatus]}</span>
                              {w.isPrimary && <span className="text-xs text-text-faint">primary</span>}
                              {w.status === "archived" && <span className="rounded bg-bg px-1.5 text-xs text-text-faint">archived</span>}
                            </div>
                            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-text-faint">
                              <span className="font-mono">{w.branch}</span>
                              <span>{agentLabel(w.agentType)}</span>
                              {d && <DiffStat {...d} />}
                            </div>
                          </div>
                          <button
                            onClick={() => onOpenFull({ workspaceId: w.id })}
                            className="h-[30px] flex-shrink-0 rounded-md border border-border-strong bg-bg-hover px-3 text-sm hover:text-white"
                          >
                            Terminal
                          </button>
                          <button
                            onClick={() => onOpenFull({ workspaceId: w.id, tab: "diff" })}
                            className="hidden h-[30px] flex-shrink-0 rounded-md border border-border-strong px-3 text-sm text-text-muted hover:text-text sm:block"
                          >
                            Diff
                          </button>
                          {wsActions.renderMenu(w, { className: "relative flex-shrink-0", alwaysVisible: true })}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            {/* meta column */}
            <div className="flex w-full flex-shrink-0 flex-col gap-4 lg:w-[280px]">
              <button
                onClick={openPrimary}
                className="h-10 rounded-[9px] bg-accent text-[14px] font-semibold text-white transition-colors hover:bg-accent-hover"
              >
                {workspaces.length ? "Open workspace" : "Start workspace"}
              </button>
              <dl className="rounded-[10px] border border-border bg-bg-panel px-3.5 py-1">
                <MetaRow label="Status">
                  <select
                    value={task.stageId}
                    onChange={(e) => update({ stageId: e.target.value })}
                    aria-label="Status"
                    className="rounded-md border border-transparent bg-transparent py-0.5 text-right text-sm text-text outline-none hover:border-border-strong focus:border-accent"
                  >
                    {stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </MetaRow>
                <MetaRow label="Priority">
                  <select
                    value={task.priority}
                    onChange={(e) => update({ priority: e.target.value as Priority })}
                    aria-label="Priority"
                    className="rounded-md border border-transparent bg-transparent py-0.5 text-right text-sm text-text outline-none hover:border-border-strong focus:border-accent"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </MetaRow>
                {project && <MetaRow label="Project">{project.name}</MetaRow>}
                {project && (
                  <MetaRow label="Base branch">
                    <span className="font-mono text-xs">{project.defaultBranch}</span>
                  </MetaRow>
                )}
                {project && <MetaRow label="Default agent">{agentLabel(project.defaultAgentType)}</MetaRow>}
                <MetaRow label="Created">{formatDate(task.createdAt)}</MetaRow>
              </dl>
              <div className="flex gap-2">
                <button onClick={() => setShowEdit(true)} className="h-[34px] flex-1 rounded-lg border border-border-strong text-sm hover:bg-bg-hover">
                  Edit task
                </button>
                <button
                  onClick={() => {
                    setDeleteBranches(false);
                    setShowDelete(true);
                  }}
                  className="h-[34px] flex-1 rounded-lg border border-status-exited/50 text-sm text-status-exited hover:bg-status-exited/10"
                >
                  Delete
                </button>
              </div>
              <p className="text-xs leading-[18px] text-text-faint">The description is sent as the agent's first prompt when a new workspace starts.</p>
            </div>
          </div>
        )}
      </aside>

      {task && showEdit && (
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
      {task && showCreate && (
        <CreateWorkspaceModal
          projectId={task.projectId}
          defaultName={task.title}
          onClose={() => setShowCreate(false)}
          onCreate={async (opts) => {
            const w = await api.createWorkspace(task.id, opts);
            setShowCreate(false);
            onTaskChanged();
            onOpenFull({ workspaceId: w.id });
          }}
        />
      )}
      {task && showDelete && (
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
            onClose();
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
    </>
  );
}

function MetaRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border py-2.5 text-sm first:border-t-0">
      <dt className="text-text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right text-text">{children}</dd>
    </div>
  );
}

export function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-bg-hover hover:text-text"
    >
      {children}
    </button>
  );
}
