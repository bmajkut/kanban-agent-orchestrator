import { useEffect, useMemo, useState } from "react";
import { api } from "../api.ts";
import { needsAttention, useSeen } from "../attention.ts";
import { navigate } from "../router.ts";
import { useStore } from "../store.ts";
import { displayStatus, STATUS_LABEL } from "../status.ts";
import type { Project, Stage, Task, Workspace } from "../types.ts";
import { CleanupModal } from "./CleanupModal.tsx";
import { NewTaskModal } from "./NewTaskModal.tsx";
import { ProjectSettingsModal } from "./ProjectModals.tsx";
import { SidebarButton } from "./Sidebar.tsx";
import { BroomIcon, GearIcon, StatusDot, toast } from "./ui.tsx";
import { useWorkspaceActions } from "./WorkspaceActions.tsx";

const PRIO_BADGE: Record<string, string> = {
  low: "bg-prio-low/15 text-prio-low",
  high: "bg-prio-high/15 text-prio-high",
  urgent: "bg-prio-urgent/15 text-prio-urgent",
};

export function Board({ project, onProjectChanged }: { project: Project; onProjectChanged: () => void }) {
  const { workspaces, changes } = useStore();
  const seen = useSeen();
  const actions = useWorkspaceActions();
  const [stages, setStages] = useState<Stage[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [dragTask, setDragTask] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [newTaskStage, setNewTaskStage] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showCleanup, setShowCleanup] = useState(false);

  const load = async () => {
    const [s, t] = await Promise.all([api.listStages(project.id), api.listTasks(project.id)]);
    setStages(s);
    setTasks(t);
    return s;
  };
  useEffect(() => {
    load().catch(() => {});
  }, [project.id, changes]);

  const byTask = useMemo(() => {
    const m = new Map<string, Workspace[]>();
    for (const w of workspaces) m.set(w.taskId, [...(m.get(w.taskId) ?? []), w]);
    return m;
  }, [workspaces]);

  const lastStage = stages[stages.length - 1];

  const moveTask = async (taskId: string, stageId: string) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task || task.stageId === stageId) return;
    setTasks((ts) => ts.map((t) => (t.id === taskId ? { ...t, stageId } : t)));
    try {
      await api.updateTask(taskId, { stageId });
    } catch (e: any) {
      toast(e.message);
    }
    load().catch(() => {});
    const active = byTask.get(taskId) ?? [];
    if (lastStage && stageId === lastStage.id && active.length) {
      actions.archiveMany(`"${task.title}" is done — archive its workspace${active.length > 1 ? "s" : ""}?`, active);
    }
  };

  const openNewTask = async () => {
    const s = stages.length ? stages : await load();
    setNewTaskStage(s[0]?.id ?? null);
  };

  return (
    <>
      <header className="flex items-center gap-2 border-b border-border bg-bg-elevated/60 px-3 py-3 sm:gap-3 sm:px-5">
        <SidebarButton />
        <h1 className="truncate text-base font-semibold tracking-tight">{project.name}</h1>
        <button
          onClick={() => setShowSettings(true)}
          title="Project settings"
          className="flex-shrink-0 rounded-md p-1.5 text-text-faint transition-colors hover:bg-bg-hover hover:text-text"
        >
          <GearIcon />
        </button>
        <button
          onClick={() => setShowCleanup(true)}
          title="Clean up finished workspaces and leftover branches"
          className="flex-shrink-0 rounded-md p-1.5 text-text-faint transition-colors hover:bg-bg-hover hover:text-text"
        >
          <BroomIcon />
        </button>
        {project.hasRepo ? (
          <>
            <span className="ml-1 hidden truncate font-mono text-xs text-text-faint lg:inline">{project.repoPath}</span>
            <span className="hidden flex-shrink-0 rounded-md bg-bg-panel px-2 py-0.5 font-mono text-xs text-text-muted sm:inline">
              {project.baseFromRemote ? `origin/${project.defaultBranch}` : project.defaultBranch}
            </span>
          </>
        ) : (
          <span
            className="hidden flex-shrink-0 rounded-md bg-bg-panel px-2 py-0.5 text-xs text-text-faint sm:inline"
            title="Agents of this project work in plain folders — attach a repository in the project settings"
          >
            no repository
          </span>
        )}
        {project.available === false && (
          <span className="flex-shrink-0 rounded-md bg-status-exited/20 px-2 py-0.5 text-xs text-status-exited">repo unavailable</span>
        )}
        <button onClick={openNewTask} className="btn-primary ml-auto flex-shrink-0 px-3 shadow-sm sm:px-3.5">
          + New task
        </button>
      </header>

      <div className="flex flex-1 gap-3 overflow-x-auto p-4">
        {stages.map((stage) => {
          const colTasks = tasks.filter((t) => t.stageId === stage.id).sort((a, b) => a.position - b.position);
          return (
            <div
              key={stage.id}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(stage.id);
              }}
              onDragLeave={() => setDragOver((s) => (s === stage.id ? null : s))}
              onDrop={() => {
                if (dragTask) moveTask(dragTask, stage.id);
                setDragTask(null);
                setDragOver(null);
              }}
              className={`flex min-w-72 flex-1 flex-col rounded-xl border bg-bg-elevated transition-colors ${
                dragOver === stage.id ? "border-accent ring-1 ring-accent/40" : "border-border"
              }`}
            >
              <div className="flex items-center justify-between px-3 pb-1.5 pt-2.5">
                <span className="text-sm font-semibold text-text">{stage.name}</span>
                <span className="rounded-md bg-bg-panel px-1.5 py-0.5 text-xs text-text-faint">{colTasks.length}</span>
              </div>
              <button
                onClick={() => setNewTaskStage(stage.id)}
                className="mx-2 mb-2 rounded-lg border border-dashed border-border px-2 py-1.5 text-left text-sm text-text-faint transition-colors hover:border-border-strong hover:bg-bg-hover hover:text-text"
              >
                + Task
              </button>
              <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                {colTasks.map((t) => {
                  const wss = byTask.get(t.id) ?? [];
                  const waiting = wss.some((w) => needsAttention(w, seen));
                  return (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={() => setDragTask(t.id)}
                      onClick={() => navigate(`/tasks/${t.id}`)}
                      className={`group cursor-pointer rounded-lg border bg-bg-panel p-3 transition-all hover:border-border-strong hover:bg-bg-hover ${
                        waiting ? "border-status-waiting/60" : "border-border"
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1 text-sm leading-snug">{t.title}</div>
                        {PRIO_BADGE[t.priority] && (
                          <span className={`flex-shrink-0 rounded px-1.5 py-px text-[10px] font-medium uppercase ${PRIO_BADGE[t.priority]}`}>
                            {t.priority}
                          </span>
                        )}
                      </div>
                      {t.description && <div className="mt-1 line-clamp-2 text-xs text-text-muted">{t.description}</div>}
                      {wss.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {wss.map((w) => {
                            const st = displayStatus(w);
                            return (
                              <button
                                key={w.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigate(`/workspaces/${w.id}`);
                                }}
                                title={`${w.name} — ${STATUS_LABEL[st]}`}
                                className="flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-bg px-1.5 py-0.5 text-[11px] text-text-muted hover:bg-bg-elevated hover:text-text"
                              >
                                <StatusDot status={st} pulse={st === "working"} />
                                <span className="truncate">{w.name !== t.title ? w.name : STATUS_LABEL[st]}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {newTaskStage && <NewTaskModal project={project} stages={stages} defaultStageId={newTaskStage} onClose={() => setNewTaskStage(null)} />}

      {showSettings && (
        <ProjectSettingsModal
          project={project}
          onClose={() => setShowSettings(false)}
          onChanged={() => {
            setShowSettings(false);
            onProjectChanged();
            load().catch(() => {});
          }}
          onDeleted={() => {
            setShowSettings(false);
            onProjectChanged();
            navigate("/");
          }}
        />
      )}

      {showCleanup && <CleanupModal project={project} onClose={() => setShowCleanup(false)} />}
    </>
  );
}
