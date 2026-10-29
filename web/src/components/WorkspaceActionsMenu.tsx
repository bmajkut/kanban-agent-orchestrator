import type { Workspace } from "../types.ts";
import { MoreIcon } from "./ui.tsx";
import { useWorkspaceActions } from "./WorkspaceActions.tsx";

// "..." action menu for a workspace list item (task sidebar, global sidebar). Kept out of the
// row itself so the row's own click can stay "open this workspace" without ambiguity.
// Revealed on hover on desktop, always visible on touch screens.
export function WorkspaceActionsMenu({
  workspace,
  open,
  onToggle,
  onDeleted,
}: {
  workspace: Workspace;
  open: boolean;
  onToggle: () => void;
  onDeleted?: () => void;
}) {
  const actions = useWorkspaceActions();
  const run = (fn: () => void) => () => {
    onToggle();
    fn();
  };
  const active = workspace.status === "active";
  return (
    <div className="absolute right-1 top-1.5">
      <button
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        title="Workspace actions"
        className={`rounded-md p-1 text-text-faint transition-opacity hover:bg-bg-hover hover:text-text ${open ? "opacity-100" : "hover-reveal"}`}
      >
        <MoreIcon />
      </button>
      {open && (
        <>
          <div
            className="fixed inset-0 z-20"
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
          />
          <div className="absolute right-0 top-full z-30 mt-1 w-40 overflow-hidden rounded-lg border border-border bg-bg-elevated py-1 shadow-xl">
            {active && workspace.live && (
              <>
                <MenuItem onClick={run(() => actions.restart(workspace))}>Restart agent</MenuItem>
                <MenuItem onClick={run(() => actions.stop(workspace))}>Stop agent</MenuItem>
              </>
            )}
            {active && !workspace.live && <MenuItem onClick={run(() => actions.start(workspace))}>Start agent</MenuItem>}
            {active ? (
              <MenuItem onClick={run(() => actions.archive(workspace))}>Archive</MenuItem>
            ) : (
              <MenuItem onClick={run(() => actions.resume(workspace))}>Resume</MenuItem>
            )}
            <MenuItem danger onClick={run(() => actions.remove(workspace, onDeleted))}>
              Delete
            </MenuItem>
          </div>
        </>
      )}
    </div>
  );
}

function MenuItem({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`block w-full px-3 py-1.5 text-left text-sm ${
        danger ? "text-status-exited hover:bg-status-exited/10" : "text-text-muted hover:bg-bg-hover hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}
