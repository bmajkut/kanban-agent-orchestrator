import { useEffect, useState } from "react";
import { api } from "./api.ts";
import type { Stage, Task, Workspace } from "./types.ts";

// A task + its project's stages + its workspaces (polled every 4s for runtime statuses).
// Shared by the task panel and the full-screen task view.
export function useTask(taskId: string) {
  const [task, setTask] = useState<Task | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reloadWorkspaces = async () => {
    try {
      setWorkspaces(await api.listWorkspaces(taskId));
    } catch {
      /* transient — next poll reconciles */
    }
  };

  useEffect(() => {
    let cancelled = false;
    setTask(null);
    setError(null);
    setWorkspaces([]);
    api
      .getTask(taskId)
      .then(async (t) => {
        if (cancelled) return;
        setTask(t);
        const s = await api.listStages(t.projectId);
        if (!cancelled) setStages(s);
      })
      .catch((e) => !cancelled && setError(e.message));
    reloadWorkspaces();
    const timer = setInterval(reloadWorkspaces, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [taskId]);

  return { task, setTask, stages, workspaces, reloadWorkspaces, error };
}
