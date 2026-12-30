import { useState } from "react";
import type { Workspace } from "../types.ts";
import { MoreIcon } from "../ui.tsx";
import { useWorkspaceActions } from "./WorkspaceActions.tsx";

// "..." action menu for a workspace (top-bar Workspaces menu, task screen). Kept out of the row
// itself so the row's own click can stay "open this workspace" without ambiguity. Revealed on
// hover on desktop, always visible on touch screens (or with `alwaysVisible`).
export function WorkspaceActionsMenu({
  workspace,
  className = "absolute right-1 top-1.5",
  alwaysVisible = false,
  extraItems = [],
  onDeleted,
}: {
  workspace: Workspace;
  className?: string;
  alwaysVisible?: boolean;
  extraItems?: { label: string; onClick: () => void }[];
  onDeleted?: () => void;
}) {
  const actions = useWorkspaceActions();
  const [open, setOpen] = useState(false);
  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const active = workspace.status === "active";
  // An agent's workspace runs headless sessions of its own until the user takes it over.
  const own = !workspace.agentId || !!workspace.takenOver;
  return (
    <div className={className}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title="Workspace actions"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`rounded-md p-1 text-text-faint transition-opacity hover:bg-bg-hover hover:text-text ${open || alwaysVisible ? "opacity-100" : "hover-reveal"}`}
      >
        <MoreIcon />
      </button>
      {open && (
        <>
          <div
            className="fixed inset-0 z-20"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
            }}
          />
          <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-48 overflow-hidden rounded-lg border border-border bg-bg-elevated py-1 shadow-xl">
            {extraItems.map((it) => (
              <MenuItem key={it.label} onClick={run(it.onClick)}>
                {it.label}
              </MenuItem>
            ))}
            {active && own && workspace.live && (
              <>
                <MenuItem onClick={run(() => actions.restart(workspace))}>Restart agent</MenuItem>
                <MenuItem onClick={run(() => actions.stop(workspace))}>Stop agent</MenuItem>
              </>
            )}
            {active && own && !workspace.live && <MenuItem onClick={run(() => actions.start(workspace))}>Start agent</MenuItem>}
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
      role="menuitem"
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
