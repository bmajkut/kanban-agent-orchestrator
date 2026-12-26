export interface Project {
  id: string;
  name: string;
  repoPath: string;
  defaultBranch: string;
  defaultAgentType: string;
  createdAt: number;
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
}

export type RuntimeStatus = "idle" | "running" | "waiting-for-input" | "exited";

export interface Workspace {
  id: string;
  taskId: string;
  name: string;
  branch: string;
  worktreePath: string | null;
  baseBranch: string;
  agentType: string;
  agentSessionId: string | null;
  runtimeStatus: RuntimeStatus;
  status: "active" | "archived";
  isPrimary: boolean;
  createdAt: number;
  live?: boolean;
  ptySize?: { cols: number; rows: number } | null; // current PTY geometry while the session is alive
  taskTitle?: string; // attached by the global workspace list API
  projectName?: string; // attached by the global workspace list API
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
