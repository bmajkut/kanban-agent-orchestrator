export interface Project {
  id: string;
  name: string;
  repoPath: string;
  defaultBranch: string;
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
  updatedAt: number;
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
  taskTitle?: string; // dołączany przez globalne API listy workspace'ów
  projectName?: string; // dołączany przez globalne API listy workspace'ów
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
