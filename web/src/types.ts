export interface Project {
  id: string;
  name: string;
  repoPath: string | null; // null = a project without a git repository
  defaultBranch: string | null;
  defaultAgentType: string;
  baseFromRemote: boolean;
  branchPrefix: string;
  createdAt: number;
  hasRepo: boolean;
  available?: boolean;
}

export interface Stage {
  id: string;
  projectId: string;
  name: string;
  position: number;
}

export type Priority = "low" | "medium" | "high" | "urgent";

export interface Task {
  id: string;
  projectId: string;
  stageId: string;
  title: string;
  description: string;
  priority: Priority;
  position: number;
  createdAt: number;
  updatedAt: number;
  // agent team cycle (absent = manual task)
  autoState?: string | null;
  autoKind?: string | null;
  waitReason?: string | null;
  queue?: { what: string; ahead: number; hold: "stopped" | "limit" | "retry" | null; until: number | null };
  issueNumber?: number | null;
  issueUrl?: string | null;
  prNumber?: number | null;
  prUrl?: string | null;
  rounds?: number;
  ownerAgentId?: string | null;
  autoData?: Record<string, any> | null;
}

// Every task across projects — for the quick switcher.
export interface TaskSummary {
  id: string;
  title: string;
  projectId: string;
  stageId: string;
  projectName: string;
  stageName: string;
}

export type RuntimeStatus = "idle" | "running" | "waiting-for-input" | "exited";

// worktree: own branch · detached: worktree without a branch · scratch: plain folder, no git
export type WorkspaceKind = "worktree" | "detached" | "scratch";

export interface Workspace {
  id: string;
  taskId: string;
  name: string;
  kind: WorkspaceKind;
  branch: string;
  worktreePath: string | null;
  baseBranch: string;
  agentType: string;
  agentSessionId: string | null;
  runtimeStatus: RuntimeStatus;
  runtimeStatusAt: number | null;
  status: "active" | "archived";
  isPrimary: boolean;
  createdAt: number;
  live?: boolean;
  tokens?: string | null;
  detached?: boolean;
  agentId?: string | null; // set = a team agent's workspace (a read-only preview until taken over)
  takenOver?: boolean;
  ptySize?: { cols: number; rows: number } | null; // current PTY geometry while the session is alive
  taskTitle?: string; // attached by the global workspace list API
  projectId?: string; // attached by the global workspace list API
  projectName?: string; // attached by the global workspace list API
  lastActivity?: number | null;
}

// Sent over the terminal WebSocket: whether an agent is attached and what starting it would do.
export interface SessionState {
  live: boolean;
  starting: boolean;
  runtimeStatus: RuntimeStatus;
  runtimeStatusAt: number | null;
  tokens: string | null;
  hasRun: boolean;
  canResume: boolean;
  reason: string | null;
  error: string | null;
}

export interface WorkspaceInfo {
  kind: WorkspaceKind;
  path: string | null;
  branch: string | null;
  detached: boolean;
  baseRef: string | null;
  ahead: number;
  behind: number;
  files: number;
  additions: number;
  deletions: number;
  uncommitted: number;
  lastActivity: number | null;
}

export interface Branches {
  local: string[];
  remote: string[];
}

export interface CleanupScan {
  doneWorkspaces: { id: string; name: string; taskTitle: string; live: boolean }[];
  orphanWorktrees: { path: string; branch: string | null; dirty: boolean }[];
  leftoverBranches: { name: string; uniqueCommits: number }[];
  baseRef: string | null;
}

export interface CleanupResult {
  kind: string;
  item: string;
  ok: boolean;
  error?: string;
}

export interface FsEntry {
  name: string;
  path: string;
}

export interface BrowseResult {
  path: string;
  parent: string | null;
  exists: boolean;
  isGitRepo: boolean;
  entries: FsEntry[];
  error: string | null;
}

export interface AgentTypeInfo {
  id: string;
  label: string;
  supportsResume: boolean;
}

export interface DiffFile {
  path: string;
  oldPath: string | null;
  status: string;
  patch: string;
  additions: number;
  deletions: number;
  binary: boolean;
}

export type WorkspaceMode = "new" | "existing" | "detached" | "scratch";

export interface CreateWorkspaceOpts {
  name?: string;
  mode?: WorkspaceMode;
  branch?: string;
  baseBranch?: string;
  agentType?: string;
  start?: boolean;
}
