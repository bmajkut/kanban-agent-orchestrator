import type { Workspace } from "../types.ts";

// "..." action menu for a workspace list item (task sidebar, global project sidebar). Shows
// Archive/Resume depending on status, plus Delete — kept out of the row itself so the row's
// own click can stay "select this workspace" without ambiguity.
export function WorkspaceActionsMenu({
  workspace,
  open,
  onToggle,
  onArchive,
  onResume,
  onDelete,
  className = "absolute right-1 top-1.5",
  alwaysVisible = false,
  extraItems = [],
}: {
  workspace: Workspace;
  open: boolean;
  onToggle: () => void;
  onArchive: () => void;
  onResume: () => void;
  onDelete: () => void;
  className?: string;
  alwaysVisible?: boolean;
  extraItems?: { label: string; onClick: () => void }[];
}) {
  return (
    <div className={className}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        title="Workspace actions"
        className={`rounded-md p-1 text-text-faint transition-opacity hover:bg-bg-hover hover:text-text ${
          open || alwaysVisible ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
      >
        <MoreIcon />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={onToggle} />
          <div className="absolute right-0 top-full z-30 mt-1 w-48 overflow-hidden rounded-lg border border-border bg-bg-elevated py-1 shadow-xl">
            {extraItems.map((it) => (
              <MenuItem key={it.label} onClick={() => { it.onClick(); onToggle(); }}>
                {it.label}
              </MenuItem>
            ))}
            {workspace.status === "active" ? (
              <MenuItem onClick={onArchive}>Archive</MenuItem>
            ) : (
              <MenuItem onClick={onResume}>Resume</MenuItem>
            )}
            <MenuItem danger onClick={onDelete}>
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

function MoreIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="5" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="12" cy="19" r="1.5" />
    </svg>
  );
}
