import { useCallback, useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Priority, Project, Workspace } from "../types.ts";
import { useTask } from "../useTask.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { CreateWorkspaceModal, EditTaskModal } from "./TaskDialogs.tsx";
import { useWorkspaceActions } from "./WorkspaceActions.tsx";
import {
  DiffStat,
  PRIORITIES,
  PriorityChip,
  STATUS_LABEL,
  STATUS_TEXT,
  agentLabel,
  formatDate,
  statusDot,
  useEscape,
} from "../ui.tsx";

// Task page (/tasks/:id) — fills everything below the top bar. One place per action:
// status/priority are edited inline, title/description via "Edit", a workspace row opens its
// terminal, "+ New workspace" starts another agent session.
export function TaskPage({
  taskId,
  project,
  onBack,
  onOpenWorkspace,
  onTaskChanged,
}: {
  taskId: string;
  project: Project | null;
  onBack: () => void;
  onOpenWorkspace: (workspaceId: string) => void;
  onTaskChanged: () => void;
}) {
  const { task, setTask, stages, workspaces, reloadWorkspaces, error: loadError } = useTask(taskId);
  const [error, setError] = useState<string | null>(null);
  const [showEdit, setShowEdit] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteBranches, setDeleteBranches] = useState(false);
  const [diffs, setDiffs] = useState<Record<string, { additions: number; deletions: number }>>({});
  const wsActions = useWorkspaceActions({ onChanged: reloadWorkspaces, onError: setError });

  const anyDialog = showEdit || showCreate || showDelete || !!wsActions.dialogs;
  useEscape(useCallback(onBack, [onBack]), !anyDialog);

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

  const stage = stages.find((s) => s.id === task?.stageId);
  const attention: Workspace | undefined =
    workspaces.find((w) => w.runtimeStatus === "waiting-for-input") ?? workspaces.find((w) => w.runtimeStatus === "running");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 flex-shrink-0 items-center gap-2 border-b border-border bg-bg-elevated px-3 text-sm sm:px-5">
        <button onClick={onBack} className="-ml-1 h-[30px] flex-shrink-0 rounded-md px-2 text-text-muted hover:bg-bg-hover hover:text-text">
          ← Board
        </button>
        <span className="hidden min-w-0 truncate text-text-faint sm:inline">
          {project?.name}
          {stage && ` › ${stage.name}`}
        </span>
        <div className="flex-1" />
        {task && (
          <>
            <button onClick={() => setShowEdit(true)} className="h-[30px] rounded-md border border-border-strong px-3 hover:bg-bg-hover">
              Edit
            </button>
            <button
              onClick={() => {
                setDeleteBranches(false);
                setShowDelete(true);
              }}
              className="h-[30px] rounded-md px-3 text-status-exited hover:bg-status-exited/10"
            >
              Delete
            </button>
          </>
        )}
      </div>

      {loadError ? (
        <div className="p-8 text-center text-text-muted">Task not found (it may have been deleted).</div>
      ) : !task ? (
        <div className="p-8 text-center text-text-muted">Loading task…</div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[1400px] flex-col gap-8 px-4 py-6 sm:px-8 sm:py-8 lg:flex-row lg:gap-12">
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

              <section aria-label="Description" className="max-w-[76ch]">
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
                  <span className="hidden text-xs text-text-faint sm:inline">— click one to open its terminal</span>
                  <button
                    onClick={() => setShowCreate(true)}
                    className="ml-auto h-8 rounded-lg bg-accent px-3 text-sm font-medium text-white hover:bg-accent-hover"
                  >
                    + New workspace
                  </button>
                </div>
                {workspaces.length === 0 ? (
                  <p className="rounded-[10px] border border-dashed border-border px-4 py-5 text-sm text-text-muted">
                    No workspaces yet. A workspace is a git worktree with its own agent session — create one and the agent starts with the description as its first
                    prompt.
                  </p>
                ) : (
                  <ul className="rounded-[10px] border border-border">
                    {workspaces.map((w, i) => {
                      const d = diffs[w.id];
                      return (
                        <li key={w.id} className={`group relative ${i ? "border-t border-border" : ""}`}>
                          <button
                            onClick={() => onOpenWorkspace(w.id)}
                            title="Open terminal"
                            className={`flex w-full items-center gap-3 bg-bg-panel py-3.5 pl-4 pr-14 text-left transition-colors hover:bg-bg-hover ${
                              i === 0 ? "rounded-t-[10px]" : ""
                            } ${i === workspaces.length - 1 ? "rounded-b-[10px]" : ""}`}
                          >
                            <span className={`h-[9px] w-[9px] flex-shrink-0 rounded-full ${statusDot(w.runtimeStatus)}`} />
                            <span className="flex min-w-0 flex-1 flex-col gap-1">
                              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-[14px] font-medium group-hover:text-white">{w.name}</span>
                                <span className={`text-xs ${STATUS_TEXT[w.runtimeStatus]}`}>{STATUS_LABEL[w.runtimeStatus]}</span>
                                {w.isPrimary && <span className="text-xs text-text-faint">primary</span>}
                                {w.status === "archived" && <span className="rounded bg-bg px-1.5 text-xs text-text-faint">archived</span>}
                              </span>
                              <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-text-faint">
                                <span className="font-mono">{w.branch}</span>
                                <span>{agentLabel(w.agentType)}</span>
                                {d && <DiffStat {...d} />}
                              </span>
                            </span>
                            <span className="text-lg text-text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-text" aria-hidden="true">
                              ›
                            </span>
                          </button>
                          {wsActions.renderMenu(w, { className: "absolute right-3 top-1/2 -translate-y-1/2", alwaysVisible: true })}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>

            {/* meta column */}
            <div className="flex w-full flex-shrink-0 flex-col gap-3 lg:w-[300px]">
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
                {project && (
                  <MetaRow label="Base branch">
                    <span className="font-mono text-xs">{project.defaultBranch}</span>
                  </MetaRow>
                )}
                {project && <MetaRow label="Default agent">{agentLabel(project.defaultAgentType)}</MetaRow>}
                <MetaRow label="Created">{formatDate(task.createdAt)}</MetaRow>
              </dl>
              <p className="px-1 text-xs leading-[18px] text-text-faint">The description is sent as the agent's first prompt when a new workspace starts.</p>
            </div>
          </div>
        </div>
      )}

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
            onOpenWorkspace(w.id);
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
            onBack();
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

function MetaRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border py-2.5 text-sm first:border-t-0">
      <dt className="text-text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right text-text">{children}</dd>
    </div>
  );
}
