import { createContext, useContext, useMemo, useState } from "react";
import { api, ApiError } from "../api.ts";
import { notifyChanged } from "../store.ts";
import type { Workspace } from "../types.ts";
import { Btn, ErrorBox, toast } from "../ui.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

// Workspace actions + their confirmation dialogs, shared by every place that lists workspaces
// (top bar, task screen, board, workspace panel).
interface Actions {
  start: (w: Workspace, opts?: { fresh?: boolean }) => Promise<void>;
  stop: (w: Workspace) => Promise<void>;
  restart: (w: Workspace) => Promise<void>;
  resume: (w: Workspace) => Promise<void>;
  archive: (w: Workspace) => void;
  remove: (w: Workspace, onDeleted?: () => void) => void;
  // e.g. after a task was moved to its last stage
  archiveMany: (title: string, items: Workspace[]) => void;
}

const Ctx = createContext<Actions | null>(null);

export function useWorkspaceActions(): Actions {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("WorkspaceActionsProvider missing");
  return ctx;
}

const report = (e: unknown) => toast(e instanceof Error ? e.message : String(e));

export function WorkspaceActionsProvider({ children }: { children: React.ReactNode }) {
  const [archiveTarget, setArchiveTarget] = useState<Workspace | null>(null);
  const [archiveError, setArchiveError] = useState<unknown>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ w: Workspace; onDeleted?: () => void } | null>(null);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [bulk, setBulk] = useState<{ title: string; items: Workspace[] } | null>(null);

  const actions = useMemo<Actions>(
    () => ({
      start: (w, opts) => api.startSession(w.id, opts).then(() => {}, report),
      stop: (w) => api.stopSession(w.id).then(() => {}, report),
      restart: (w) => api.restartSession(w.id).then(() => {}, report),
      resume: async (w) => {
        try {
          await api.resumeWorkspace(w.id);
          notifyChanged();
          // An agent's workspace stays a preview — its session belongs to the agent until taken over.
          if (!w.agentId || w.takenOver) await api.startSession(w.id);
        } catch (e) {
          report(e);
        }
      },
      archive: (w) => {
        setArchiveError(null);
        setArchiveTarget(w);
      },
      remove: (w, onDeleted) => {
        setDeleteBranch(false);
        setDeleteTarget({ w, onDeleted });
      },
      archiveMany: (title, items) => {
        if (items.length) setBulk({ title, items });
      },
    }),
    [],
  );

  const doArchive = async (force: boolean) => {
    if (!archiveTarget) return;
    try {
      await api.archiveWorkspace(archiveTarget.id, force);
      notifyChanged();
      setArchiveTarget(null);
    } catch (e) {
      setArchiveError(e);
    }
  };

  const dirty = archiveError instanceof ApiError && archiveError.code === "DIRTY";

  return (
    <Ctx.Provider value={actions}>
      {children}

      {archiveTarget && (
        <ConfirmDialog
          title={`Archive workspace "${archiveTarget.name}"?`}
          body={
            archiveTarget.kind === "scratch" ? (
              <>The workspace is hidden from the active lists; its folder and conversation are kept. <b>Resume</b> brings it back.</>
            ) : (
              <>
                The worktree is removed from disk (freeing up space); the branch and the agent conversation are kept. <b>Resume</b> recreates
                it on the same branch and continues the conversation.
              </>
            )
          }
          confirmLabel="Archive"
          onCancel={() => setArchiveTarget(null)}
          onConfirm={() => doArchive(false)}
          extraActions={
            dirty ? (
              <Btn kind="danger" onClick={() => doArchive(true)}>
                Archive anyway
              </Btn>
            ) : undefined
          }
        >
          {archiveTarget.live && <p className="mb-2 text-sm text-status-waiting">Its agent is running and will be stopped.</p>}
          <ErrorBox error={archiveError} />
        </ConfirmDialog>
      )}

      {deleteTarget && (
        <ConfirmDialog
          danger
          title={`Delete workspace "${deleteTarget.w.name}"?`}
          body={
            <>
              {deleteTarget.w.kind === "scratch" ? "Its folder is deleted" : "The worktree is removed from disk"}, and the agent conversation
              history (terminal logs + the agent's own session) is deleted. This action cannot be undone.
            </>
          }
          confirmLabel="Delete workspace"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={async () => {
            try {
              await api.deleteWorkspace(deleteTarget.w.id, deleteBranch);
              notifyChanged();
              deleteTarget.onDeleted?.();
              setDeleteTarget(null);
            } catch (e) {
              report(e);
            }
          }}
        >
          {deleteTarget.w.kind === "worktree" && deleteTarget.w.branch && (
            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
              <input type="checkbox" checked={deleteBranch} onChange={(e) => setDeleteBranch(e.target.checked)} className="h-4 w-4 accent-status-exited" />
              <span>
                Also delete branch <span className="font-mono text-text">{deleteTarget.w.branch}</span>
              </span>
            </label>
          )}
        </ConfirmDialog>
      )}

      {bulk && <BulkArchiveDialog title={bulk.title} items={bulk.items} onClose={() => setBulk(null)} />}
    </Ctx.Provider>
  );
}

function BulkArchiveDialog({ title, items, onClose }: { title: string; items: Workspace[]; onClose: () => void }) {
  const [checked, setChecked] = useState<Record<string, boolean>>(() => Object.fromEntries(items.map((w) => [w.id, true])));
  const [errors, setErrors] = useState<Record<string, ApiError | Error>>({});
  const [done, setDone] = useState<Record<string, boolean>>({});

  const archive = async (ids: string[], force = false) => {
    const nextErrors = { ...errors };
    const nextDone = { ...done };
    for (const id of ids) {
      try {
        await api.archiveWorkspace(id, force);
        nextDone[id] = true;
        delete nextErrors[id];
      } catch (e: any) {
        nextErrors[id] = e;
      }
    }
    setErrors(nextErrors);
    setDone(nextDone);
    notifyChanged();
    if (items.every((w) => nextDone[w.id] || !checked[w.id]) && !Object.keys(nextErrors).length) onClose();
  };

  return (
    <ConfirmDialog
      title={title}
      body="Archiving removes the worktrees from disk and keeps branches and conversations — Resume brings any of them back."
      confirmLabel="Archive selected"
      cancelLabel="Keep them"
      onCancel={onClose}
      onConfirm={() => archive(items.filter((w) => checked[w.id] && !done[w.id]).map((w) => w.id))}
    >
      <div className="space-y-1.5">
        {items.map((w) => {
          const err = errors[w.id];
          const dirty = err instanceof ApiError && err.code === "DIRTY";
          return (
            <div key={w.id} className="rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  disabled={done[w.id]}
                  checked={!!checked[w.id] || !!done[w.id]}
                  onChange={(e) => setChecked((c) => ({ ...c, [w.id]: e.target.checked }))}
                  className="h-4 w-4 accent-accent"
                />
                <span className={`truncate ${done[w.id] ? "text-text-faint line-through" : ""}`}>{w.name}</span>
                {w.live && !done[w.id] && <span className="ml-auto flex-shrink-0 text-xs text-status-waiting">agent running</span>}
              </label>
              {err && (
                <div className="mt-1.5 flex items-center gap-2 pl-6 text-xs text-status-exited">
                  <span className="min-w-0 flex-1">{err.message}</span>
                  {dirty && (
                    <button onClick={() => archive([w.id], true)} className="flex-shrink-0 underline-offset-2 hover:underline">
                      Archive anyway
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </ConfirmDialog>
  );
}
