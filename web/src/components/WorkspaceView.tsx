import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Workspace } from "../types.ts";
import { Terminal } from "./Terminal.tsx";
import { DiffView } from "./DiffView.tsx";
import { TakeOver } from "../team/TakeOver.tsx";

const STATUS_COLOR: Record<string, string> = {
  idle: "bg-status-idle",
  running: "bg-status-running",
  "waiting-for-input": "bg-status-waiting",
  exited: "bg-status-exited",
};
const STATUS_LABEL: Record<string, string> = {
  idle: "bezczynny",
  running: "działa",
  "waiting-for-input": "czeka na input",
  exited: "zakończony",
};

// Podgląd pojedynczego workspace'a (terminal + diff) wybranego z sidebara — bez wchodzenia w task.
export function WorkspaceView({ workspace, onOpenSidebar }: { workspace: Workspace; onOpenSidebar?: () => void }) {
  const [tab, setTab] = useState<"terminal" | "diff">("terminal");

  // Po wejściu w workspace startujemy/wznawiamy sesję agenta, by terminal był żywy.
  useEffect(() => {
    if (workspace.status === "active" && (!workspace.agentId || workspace.takenOver)) api.startSession(workspace.id).catch(() => {});
    setTab("terminal");
  }, [workspace.id, workspace.takenOver]);

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-border bg-bg-elevated/60 px-3 py-3 sm:gap-3 sm:px-5">
        {onOpenSidebar && (
          <button
            onClick={onOpenSidebar}
            title="Pokaż panel"
            className="-ml-1 flex-shrink-0 rounded-md p-1.5 text-text-muted transition-colors hover:bg-bg-hover hover:text-text md:hidden"
          >
            <MenuIcon />
          </button>
        )}
        <span className={`h-2 w-2 flex-shrink-0 rounded-full ${STATUS_COLOR[workspace.runtimeStatus]}`} />
        <h1 className="truncate text-base font-semibold tracking-tight">{workspace.name}</h1>
        <span className="hidden flex-shrink-0 rounded-md bg-bg-panel px-2 py-0.5 font-mono text-xs text-text-muted sm:inline">{workspace.branch}</span>
        <span className="hidden flex-shrink-0 text-xs text-text-faint sm:inline">{STATUS_LABEL[workspace.runtimeStatus] ?? workspace.runtimeStatus}</span>
        {workspace.taskTitle && <span className="hidden truncate text-xs text-text-faint lg:inline">· {workspace.taskTitle}</span>}
        <div className="ml-auto flex flex-shrink-0 items-center gap-1">
          <TakeOver workspace={workspace} />
          <Tab active={tab === "terminal"} onClick={() => setTab("terminal")}>
            Terminal
          </Tab>
          <Tab active={tab === "diff"} onClick={() => setTab("diff")}>
            Diff
          </Tab>
        </div>
      </header>
      <div className="min-h-0 flex-1">
        {workspace.status === "archived" && (!workspace.agentId || tab === "diff") ? (
          <div className="p-8 text-center text-text-muted">
            Workspace zarchiwizowany (worktree usunięty z dysku). Otwórz task, aby go wznowić.
          </div>
        ) : tab === "terminal" ? (
          <Terminal key={`${workspace.id}:${workspace.takenOver}`} workspaceId={workspace.id} />
        ) : (
          <DiffView key={workspace.id} workspaceId={workspace.id} />
        )}
      </div>
    </div>
  );
}

function MenuIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 text-sm ${active ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"}`}
    >
      {children}
    </button>
  );
}
