import type {
  Project,
  Stage,
  Task,
  TaskSummary,
  Workspace,
  DiffFile,
  BrowseResult,
  AgentTypeInfo,
  Branches,
  CleanupScan,
  CleanupResult,
  CreateWorkspaceOpts,
  SessionState,
  WorkspaceInfo,
} from "./types.ts";

// A failed API call — `code` (e.g. LONG_PATHS, DIRTY, BAD_REF) lets the UI offer a fix.
export class ApiError extends Error {
  constructor(
    message: string,
    public code?: string,
    public hint?: string,
    public details?: string,
  ) {
    super(message);
  }
}

export async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let json: any;
  try {
    json = await res.json();
  } catch {
    throw new ApiError(`Server responded with ${res.status}`);
  }
  if (!json.ok) throw new ApiError(json.error || "request failed", json.code, json.hint, json.details);
  return json.data as T;
}

export const api = {
  agentTypes: () => req<AgentTypeInfo[]>("GET", "/agent-types"),
  // projects
  listProjects: () => req<Project[]>("GET", "/projects"),
  getProject: (id: string) => req<Project>("GET", `/projects/${id}`),
  createProject: (p: {
    name: string;
    repoPath?: string;
    defaultBranch?: string;
    defaultAgentType?: string;
    baseFromRemote?: boolean;
    branchPrefix?: string;
  }) => req<Project>("POST", "/projects", p),
  updateProject: (
    id: string,
    patch: {
      name?: string;
      repoPath?: string;
      defaultBranch?: string;
      defaultAgentType?: string;
      baseFromRemote?: boolean;
      branchPrefix?: string;
    },
  ) => req<Project>("PATCH", `/projects/${id}`, patch),
  deleteProject: (id: string) => req<boolean>("DELETE", `/projects/${id}`),
  branches: (id: string) => req<Branches>("GET", `/projects/${id}/branches`),
  fetch: (id: string) => req<Branches>("POST", `/projects/${id}/fetch`),
  enableLongPaths: (id: string) => req<boolean>("POST", `/projects/${id}/long-paths`),
  cleanupScan: (id: string) => req<CleanupScan>("GET", `/projects/${id}/cleanup`),
  cleanupApply: (id: string, body: { archive?: string[]; removeWorktrees?: string[]; deleteBranches?: string[] }) =>
    req<CleanupResult[]>("POST", `/projects/${id}/cleanup`, body),
  // filesystem (repo path picker / local repo creation)
  browse: (path?: string) => req<BrowseResult>("GET", `/fs/browse${path ? `?path=${encodeURIComponent(path)}` : ""}`),
  initRepo: (opts: { path?: string; name?: string; defaultBranch?: string }) =>
    req<{ repoPath: string; defaultBranch: string }>("POST", "/fs/init-repo", opts),
  cloneRepo: (opts: { url: string; path?: string; name?: string }) =>
    req<{ repoPath: string; defaultBranch: string }>("POST", "/fs/clone-repo", opts),
  // stages
  listStages: (projectId: string) => req<Stage[]>("GET", `/projects/${projectId}/stages`),
  createStage: (projectId: string, name: string) => req<Stage>("POST", `/projects/${projectId}/stages`, { name }),
  updateStage: (id: string, patch: { name?: string; position?: number }) => req<Stage>("PATCH", `/stages/${id}`, patch),
  deleteStage: (id: string) => req<boolean>("DELETE", `/stages/${id}`),
  // tasks
  listAllTasks: () => req<TaskSummary[]>("GET", "/tasks"),
  listTasks: (projectId: string) => req<Task[]>("GET", `/projects/${projectId}/tasks`),
  getTask: (id: string) => req<Task>("GET", `/tasks/${id}`),
  createTask: (projectId: string, t: { title: string; description?: string; stageId?: string; priority?: string }) =>
    req<Task>("POST", `/projects/${projectId}/tasks`, t),
  updateTask: (id: string, patch: Partial<Task>) => req<Task>("PATCH", `/tasks/${id}`, patch),
  moveTask: (taskId: string, stageId: string, index: number) => req<Task>("POST", `/stages/${stageId}/move-task`, { taskId, index }),
  deleteTask: (id: string, deleteBranches = false) =>
    req<boolean>("DELETE", `/tasks/${id}?deleteBranches=${deleteBranches}`),
  // workspaces
  listWorkspaces: (taskId: string) => req<Workspace[]>("GET", `/tasks/${taskId}/workspaces`),
  listWorkspacesAll: () => req<Workspace[]>("GET", "/workspaces"),
  getWorkspace: (id: string) => req<Workspace>("GET", `/workspaces/${id}`),
  workspaceInfo: (id: string) => req<WorkspaceInfo>("GET", `/workspaces/${id}/info`),
  createWorkspace: (taskId: string, opts: CreateWorkspaceOpts = {}) => req<Workspace>("POST", `/tasks/${taskId}/workspaces`, opts),
  archiveWorkspace: (id: string, force = false) => req<Workspace>("POST", `/workspaces/${id}/archive${force ? "?force=true" : ""}`),
  resumeWorkspace: (id: string) => req<Workspace>("POST", `/workspaces/${id}/resume`),
  deleteWorkspace: (id: string, deleteBranch: boolean) =>
    req<boolean>("DELETE", `/workspaces/${id}?deleteBranch=${deleteBranch}`),
  startSession: (id: string, opts: { fresh?: boolean } = {}) => req<SessionState>("POST", `/workspaces/${id}/session/start`, opts),
  stopSession: (id: string) => req<SessionState>("POST", `/workspaces/${id}/session/stop`),
  restartSession: (id: string) => req<SessionState>("POST", `/workspaces/${id}/session/restart`),
  diff: (id: string) => req<DiffFile[]>("GET", `/workspaces/${id}/diff`),
};
