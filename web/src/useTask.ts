import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { useStore } from "./store.ts";
import type { Stage, Task, Workspace } from "./types.ts";

// A task + its project's stages + its workspaces. The workspace list reloads whenever workspaces
// change (board events, here or in another tab); active ones take their live status from the store.
export function useTask(taskId: string) {
  const { workspaces: live, changes } = useStore();
  const [task, setTask] = useState<Task | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [list, setList] = useState<Workspace[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reloadWorkspaces = async () => {
    try {
      setList(await api.listWorkspaces(taskId));
    } catch {
      /* transient — the next change reconciles */
    }
  };

  useEffect(() => {
    let cancelled = false;
    setTask(null);
    setError(null);
    setList([]);
    api
      .getTask(taskId)
      .then(async (t) => {
        if (cancelled) return;
        setTask(t);
        const s = await api.listStages(t.projectId);
        if (!cancelled) setStages(s);
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  useEffect(() => {
    reloadWorkspaces();
  }, [taskId, changes]);

  // The task itself can be changed by an agent (MCP).
  useEffect(() => {
    if (!changes) return;
    let cancelled = false;
    api
      .getTask(taskId)
      .then((t) => !cancelled && setTask(t))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [taskId, changes]);

  const workspaces = list.map((w) => {
    const l = live.find((x) => x.id === w.id);
    return l ? { ...w, ...l } : w;
  });

  return { task, setTask, stages, workspaces, reloadWorkspaces, error };
}
