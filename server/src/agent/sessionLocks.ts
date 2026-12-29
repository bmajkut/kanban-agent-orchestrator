// Workspace'y, w których trwa akcja nieinteraktywna. Razem z agentRunner.isAlive (PTY)
// zapewnia najwyżej jedną sesję na workspace.
const locked = new Set<string>();

export const isLocked = (workspaceId: string) => locked.has(workspaceId);
export const lock = (workspaceId: string) => void locked.add(workspaceId);
export const unlock = (workspaceId: string) => void locked.delete(workspaceId);
