import { useState } from "react";
import { api } from "../api.ts";
import type { Workspace } from "../types.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { WorkspaceActionsMenu } from "./WorkspaceActionsMenu.tsx";

// Archive / Resume / Delete for workspaces: the "..." menu plus its confirmation dialogs, in one
// hook so the top-bar Workspaces menu, the task panel and the full-screen task view share them.
export function useWorkspaceActions({
  onChanged,
  onError,
  onDeleted,
}: {
  onChanged: () => void | Promise<void>;
  onError?: (message: string) => void;
  onDeleted?: (w: Workspace) => void;
}) {
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [target, setTarget] = useState<Workspace | null>(null);
  const [dialog, setDialog] = useState<"archive" | "delete" | null>(null);
  const [deleteBranch, setDeleteBranch] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e: any) {
      onError?.(e.message);
    }
    await onChanged();
  };

  // A plain render function (not a component) so the menu isn't remounted on every render.
  const renderMenu = (workspace: Workspace, opts: { className?: string; alwaysVisible?: boolean; extraItems?: { label: string; onClick: () => void }[] } = {}) => (
    <WorkspaceActionsMenu
      workspace={workspace}
      className={opts.className}
      alwaysVisible={opts.alwaysVisible}
      extraItems={opts.extraItems}
      open={menuFor === workspace.id}
      onToggle={() => setMenuFor((cur) => (cur === workspace.id ? null : workspace.id))}
      onArchive={() => {
        setTarget(workspace);
        setDialog("archive");
        setMenuFor(null);
      }}
      onResume={() => {
        setMenuFor(null);
        run(() => api.resumeWorkspace(workspace.id));
      }}
      onDelete={() => {
        setTarget(workspace);
        setDeleteBranch(false);
        setDialog("delete");
        setMenuFor(null);
      }}
    />
  );

  const close = () => setDialog(null);
  const dialogs =
    target && dialog === "archive" ? (
      <ConfirmDialog
        title={`Archive workspace "${target.name}"?`}
        body={
          <>
            The worktree will be removed from disk (freeing up space), but the agent conversation history will be kept. You can <b>Resume</b> at any time — the worktree will be recreated on the same branch and the session reattached.
          </>
        }
        confirmLabel="Archive"
        onCancel={close}
        onConfirm={async () => {
          await run(() => api.archiveWorkspace(target.id));
          close();
        }}
      />
    ) : target && dialog === "delete" ? (
      <ConfirmDialog
        danger
        title={`Delete workspace "${target.name}"?`}
        body={
          <>
            The worktree will be removed from disk, and the agent conversation history (terminal logs + agent session) will be deleted. This action cannot be undone.
          </>
        }
        confirmLabel="Delete workspace"
        onCancel={close}
        onConfirm={async () => {
          await run(() => api.deleteWorkspace(target.id, deleteBranch));
          onDeleted?.(target);
          close();
        }}
      >
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
          <input type="checkbox" checked={deleteBranch} onChange={(e) => setDeleteBranch(e.target.checked)} className="h-4 w-4 accent-status-exited" />
          <span>
            Also delete branch <span className="font-mono text-text">{target.branch}</span>
          </span>
        </label>
      </ConfirmDialog>
    ) : null;

  return { renderMenu, dialogs };
}
