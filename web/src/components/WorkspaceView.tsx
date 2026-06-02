import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Workspace } from "../types.ts";
import { Terminal } from "./Terminal.tsx";
import { DiffView } from "./DiffView.tsx";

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
export function WorkspaceView({ workspace }: { workspace: Workspace }) {
  const [tab, setTab] = useState<"terminal" | "diff">("terminal");

  // Po wejściu w workspace startujemy/wznawiamy sesję agenta, by terminal był żywy.
  useEffect(() => {
    if (workspace.status === "active") api.startSession(workspace.id).catch(() => {});
    setTab("terminal");
  }, [workspace.id]);

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-border bg-bg-elevated/60 px-5 py-3">
        <span className={`h-2 w-2 flex-shrink-0 rounded-full ${STATUS_COLOR[workspace.runtimeStatus]}`} />
        <h1 className="truncate text-base font-semibold tracking-tight">{workspace.name}</h1>
        <span className="rounded-md bg-bg-panel px-2 py-0.5 font-mono text-xs text-text-muted">{workspace.branch}</span>
        <span className="text-xs text-text-faint">{STATUS_LABEL[workspace.runtimeStatus] ?? workspace.runtimeStatus}</span>
        {workspace.taskTitle && <span className="truncate text-xs text-text-faint">· {workspace.taskTitle}</span>}
        <div className="ml-auto flex items-center gap-1">
          <Tab active={tab === "terminal"} onClick={() => setTab("terminal")}>
            Terminal
          </Tab>
          <Tab active={tab === "diff"} onClick={() => setTab("diff")}>
            Diff
          </Tab>
        </div>
      </header>
      <div className="min-h-0 flex-1">
        {workspace.status === "archived" ? (
          <div className="p-8 text-center text-text-muted">
            Workspace zarchiwizowany (worktree usunięty z dysku). Otwórz task, aby go wznowić.
          </div>
        ) : tab === "terminal" ? (
          <Terminal key={workspace.id} workspaceId={workspace.id} />
        ) : (
          <DiffView key={workspace.id} workspaceId={workspace.id} />
        )}
      </div>
    </div>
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
