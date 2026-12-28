import type { Project, Stage, Task, Workspace, DiffFile, BrowseResult, AgentTypeInfo } from "./types.ts";

export async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || "request failed");
  return json.data as T;
}

export const api = {
  agentTypes: () => req<AgentTypeInfo[]>("GET", "/agent-types"),
  // projects
  listProjects: () => req<Project[]>("GET", "/projects"),
  getProject: (id: string) => req<Project>("GET", `/projects/${id}`),
  createProject: (p: { name: string; repoPath: string; defaultBranch: string; defaultAgentType?: string }) =>
    req<Project>("POST", "/projects", p),
  deleteProject: (id: string) => req<boolean>("DELETE", `/projects/${id}`),
  branches: (id: string) => req<string[]>("GET", `/projects/${id}/branches`),
  // filesystem (repo path picker / local repo creation)
  browse: (path?: string) => req<BrowseResult>("GET", `/fs/browse${path ? `?path=${encodeURIComponent(path)}` : ""}`),
  initRepo: (opts: { path?: string; name?: string; defaultBranch?: string }) =>
    req<{ repoPath: string; defaultBranch: string }>("POST", "/fs/init-repo", opts),
  cloneRepo: (opts: { url: string; path?: string; name?: string }) =>
    req<{ repoPath: string; defaultBranch: string }>("POST", "/fs/clone-repo", opts),
  // stages
  listStages: (projectId: string) => req<Stage[]>("GET", `/projects/${projectId}/stages`),
  createStage: (projectId: string, name: string) => req<Stage>("POST", `/projects/${projectId}/stages`, { name }),
  deleteStage: (id: string) => req<boolean>("DELETE", `/stages/${id}`),
  // tasks
  listTasks: (projectId: string) => req<Task[]>("GET", `/projects/${projectId}/tasks`),
  getTask: (id: string) => req<Task>("GET", `/tasks/${id}`),
  createTask: (projectId: string, t: { title: string; description?: string; stageId?: string; priority?: string }) =>
    req<Task>("POST", `/projects/${projectId}/tasks`, t),
  updateProject: (id: string, patch: { name?: string; defaultBranch?: string; defaultAgentType?: string }) =>
    req<Project>("PATCH", `/projects/${id}`, patch),
  updateTask: (id: string, patch: Partial<Task>) => req<Task>("PATCH", `/tasks/${id}`, patch),
  moveTask: (taskId: string, stageId: string, index: number) => req<Task>("POST", `/stages/${stageId}/move-task`, { taskId, index }),
  deleteTask: (id: string, deleteBranches = false) =>
    req<boolean>("DELETE", `/tasks/${id}?deleteBranches=${deleteBranches}`),
  // workspaces
  listWorkspaces: (taskId: string) => req<Workspace[]>("GET", `/tasks/${taskId}/workspaces`),
  listWorkspacesAll: () => req<Workspace[]>("GET", "/workspaces"),
  getWorkspace: (id: string) => req<Workspace>("GET", `/workspaces/${id}`),
  createWorkspace: (
    taskId: string,
    opts: { name?: string; mode?: "new" | "existing"; branch?: string; baseBranch?: string; agentType?: string } = {},
  ) => req<Workspace>("POST", `/tasks/${taskId}/workspaces`, opts),
  archiveWorkspace: (id: string) => req<Workspace>("POST", `/workspaces/${id}/archive`),
  resumeWorkspace: (id: string) => req<Workspace>("POST", `/workspaces/${id}/resume`),
  deleteWorkspace: (id: string, deleteBranch: boolean) =>
    req<boolean>("DELETE", `/workspaces/${id}?deleteBranch=${deleteBranch}`),
  startSession: (id: string) => req<{ started?: boolean; alreadyRunning?: boolean }>("POST", `/workspaces/${id}/session/start`),
  diff: (id: string) => req<DiffFile[]>("GET", `/workspaces/${id}/diff`),
};
