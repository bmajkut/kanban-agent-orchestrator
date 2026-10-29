import { navigate } from "../router.ts";
import type { Workspace } from "../types.ts";
import { SidebarButton } from "./Sidebar.tsx";
import { WorkspacePanel } from "./WorkspacePanel.tsx";

// A single workspace (terminal + diff) opened from the sidebar, a notification or the switcher
// — without going through its task.
export function WorkspaceView({ workspace }: { workspace: Workspace }) {
  return (
    <WorkspacePanel
      workspace={workspace}
      header={
        <>
          <SidebarButton />
          {workspace.projectName && workspace.projectId && (
            <>
              <button
                onClick={() => navigate(`/projects/${workspace.projectId}`)}
                className="hidden flex-shrink-0 text-sm text-text-muted hover:text-text sm:inline"
              >
                {workspace.projectName}
              </button>
              <span className="hidden text-text-faint sm:inline">/</span>
            </>
          )}
          <h1 className="truncate text-sm font-semibold tracking-tight">{workspace.name}</h1>
          <button
            onClick={() => navigate(`/tasks/${workspace.taskId}`)}
            className="hidden min-w-0 flex-shrink truncate rounded-md px-1.5 py-0.5 text-xs text-text-faint hover:bg-bg-hover hover:text-text-muted md:inline"
            title="Open the task — its description and all of its workspaces"
          >
            {workspace.taskTitle && workspace.taskTitle !== workspace.name ? `task: ${workspace.taskTitle}` : "open task"}
          </button>
        </>
      }
    />
  );
}
