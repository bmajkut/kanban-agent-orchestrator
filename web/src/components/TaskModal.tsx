import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Task, Workspace, Stage, Priority } from "../types.ts";
import { Terminal } from "./Terminal.tsx";
import { DiffView } from "./DiffView.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { TaskCycle } from "../team/Decision.tsx";
import { TakeOver } from "../team/TakeOver.tsx";

const STATUS_COLOR: Record<string, string> = {
  idle: "bg-status-idle",
  running: "bg-status-running",
  "waiting-for-input": "bg-status-waiting",
  exited: "bg-status-exited",
};

const PRIO: Record<string, { label: string; color: string }> = {
  low: { label: "Niski", color: "bg-prio-low" },
  medium: { label: "Średni", color: "bg-prio-medium" },
  high: { label: "Wysoki", color: "bg-prio-high" },
  urgent: { label: "Pilny", color: "bg-prio-urgent" },
};
const PRIORITIES: Priority[] = ["low", "medium", "high", "urgent"];

export function TaskModal({ task: initialTask, stages, onClose }: { task: Task; stages: Stage[]; onClose: () => void }) {
  const [task, setTask] = useState<Task>(initialTask);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<"terminal" | "diff">("terminal");
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [showArchive, setShowArchive] = useState(false);
  const [showDeleteTask, setShowDeleteTask] = useState(false);
  const [deleteTaskBranches, setDeleteTaskBranches] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [wsListOpen, setWsListOpen] = useState(false); // drawer listy workspace'ów na małych ekranach

  const reload = async () => {
    const ws = await api.listWorkspaces(task.id);
    setWorkspaces(ws);
    setSelected((cur) => cur ?? ws.find((w) => w.status === "active")?.id ?? ws[0]?.id ?? null);
  };

  useEffect(() => {
    reload();
    const t = setInterval(reload, 4000); // odświeżanie statusów runtime
    return () => clearInterval(t);
  }, [task.id]);

  const sel = workspaces.find((w) => w.id === selected) || null;

  // Po wybraniu aktywnego workspace'a startujemy/wznawiamy sesję, by terminal był żywy.
  useEffect(() => {
    if (sel && sel.status === "active" && (!sel.agentId || sel.takenOver)) api.startSession(sel.id).then(reload).catch(() => {});
  }, [selected, sel?.takenOver]);

  const createWorkspace = async (opts: { name?: string; mode?: "new" | "existing"; branch?: string; baseBranch?: string }) => {
    setError(null);
    const w = await api.createWorkspace(task.id, opts);
    await reload();
    setSelected(w.id);
    setShowCreate(false);
    setWsListOpen(false);
  };

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await reload();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <><div className="flex h-full flex-col">
        {/* header */}
        <div className="border-b border-border px-3 py-3 sm:px-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <button
              onClick={onClose}
              className="-ml-2 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-text-muted transition-colors hover:bg-bg-hover hover:text-text"
            >
              <span className="text-base leading-none">←</span> Wróć do projektu
            </button>
            <button
              onClick={() => setWsListOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-sm text-text-muted transition-colors hover:bg-bg-hover hover:text-text md:hidden"
              title="Lista workspace'ów"
            >
              <MenuIcon /> Workspaces
            </button>
          </div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold">{task.title}</h2>
                <span className="flex items-center gap-1.5 rounded-md bg-bg-panel px-2 py-0.5 text-xs text-text-muted">
                  <span className={`h-1.5 w-1.5 rounded-full ${(PRIO[task.priority] || PRIO.medium).color}`} />
                  {(PRIO[task.priority] || PRIO.medium).label}
                </span>
              </div>
              {task.description && (
                <div className="mt-1">
                  <button
                    onClick={() => setDescExpanded((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs text-text-faint transition-colors hover:text-text-muted"
                  >
                    <span className={`inline-block transition-transform ${descExpanded ? "rotate-90" : ""}`}>▸</span>
                    Opis
                  </button>
                  {descExpanded && (
                    <p className="mt-1 whitespace-pre-wrap text-sm text-text-muted">{task.description}</p>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-shrink-0 items-center gap-2">
              <button
                onClick={() => setShowEdit(true)}
                className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-muted transition-colors hover:bg-bg-hover hover:text-text"
              >
                Edytuj
              </button>
              <button
                onClick={() => { setDeleteTaskBranches(false); setShowDeleteTask(true); }}
                className="rounded-lg border border-status-exited/40 px-3 py-1.5 text-sm text-status-exited transition-colors hover:bg-status-exited/10"
              >
                Usuń task
              </button>
            </div>
          </div>
        </div>

        <TaskCycle taskId={task.id} />
        {error && <div className="bg-status-exited/15 px-5 py-2 text-sm text-status-exited">{error}</div>}

        <div className="relative flex min-h-0 flex-1">
          {/* backdrop drawera na mobile */}
          {wsListOpen && (
            <div className="absolute inset-0 z-20 bg-black/50 md:hidden" onClick={() => setWsListOpen(false)} />
          )}
          {/* workspaces sidebar — drawer na małych ekranach, statyczna kolumna na md+ */}
          <div
            className={`absolute inset-y-0 left-0 z-30 flex w-64 flex-col border-r border-border bg-bg-elevated transition-transform duration-200 md:static md:z-auto md:translate-x-0 md:bg-transparent ${
              wsListOpen ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            <div className="flex items-center justify-between px-4 py-2">
              <span className="text-xs font-medium uppercase tracking-wide text-text-faint">Workspaces</span>
              <button
                onClick={() => setWsListOpen(false)}
                className="rounded-md p-1 text-text-muted hover:bg-bg-hover hover:text-text md:hidden"
                title="Zamknij listę"
              >
                <CloseIcon />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-2">
              {workspaces.map((w) => (
                <button
                  key={w.id}
                  onClick={() => { setSelected(w.id); setWsListOpen(false); }}
                  className={`mb-1 flex w-full flex-col gap-1 rounded-lg px-3 py-2 text-left ${
                    selected === w.id ? "bg-bg-hover ring-1 ring-border-strong" : "hover:bg-bg-panel"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${STATUS_COLOR[w.runtimeStatus]}`} />
                    <span className="truncate text-sm">{w.name}</span>
                    {w.isPrimary && <span className="ml-auto text-xs text-text-faint">primary</span>}
                  </div>
                  <div className="flex items-center gap-2 pl-4 font-mono text-xs text-text-faint">
                    <span className="truncate">{w.branch}</span>
                    {w.status === "archived" && <span className="rounded bg-bg px-1 text-text-faint">archived</span>}
                  </div>
                </button>
              ))}
              {workspaces.length === 0 && <p className="px-3 py-4 text-sm text-text-muted">Brak workspace'ów.</p>}
            </div>
            <button
              onClick={() => setShowCreate(true)}
              className="m-2 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-hover"
            >
              + Nowy workspace
            </button>
          </div>

          {/* main panel */}
          <div className="flex min-w-0 flex-1 flex-col">
            {sel ? (
              <>
                <div className="flex items-center gap-1 border-b border-border px-3 py-2">
                  <Tab active={tab === "terminal"} onClick={() => setTab("terminal")}>
                    Terminal
                  </Tab>
                  <Tab active={tab === "diff"} onClick={() => setTab("diff")}>
                    Diff
                  </Tab>
                  <div className="ml-auto flex items-center gap-1">
                    <TakeOver workspace={sel} onDone={reload} />
                    {sel.status === "active" ? (
                      <ActionBtn onClick={() => setShowArchive(true)}>Archiwizuj</ActionBtn>
                    ) : (
                      <ActionBtn onClick={() => act(() => api.resumeWorkspace(sel.id))}>Wznów</ActionBtn>
                    )}
                    <ActionBtn
                      danger
                      onClick={() => {
                        setDeleteBranch(false);
                        setShowDelete(true);
                      }}
                    >
                      Usuń
                    </ActionBtn>
                  </div>
                </div>
                <WorkspaceMeta workspace={sel} />
                <div className="min-h-0 flex-1">
                  {sel.status === "archived" && (!sel.agentId || tab === "diff") ? (
                    <div className="p-8 text-center text-text-muted">
                      Workspace zarchiwizowany (worktree usunięty z dysku). Kliknij <b>Wznów</b>, aby odtworzyć worktree i sesję.
                    </div>
                  ) : tab === "terminal" ? (
                    <Terminal key={`${sel.id}:${sel.takenOver}`} workspaceId={sel.id} />
                  ) : (
                    <DiffView key={sel.id} workspaceId={sel.id} />
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-text-muted">
                Wybierz workspace albo utwórz nowy — worktree powstanie automatycznie.
              </div>
            )}
          </div>
        </div>
      </div>
    {showCreate && (
      <CreateWorkspaceModal
        projectId={task.projectId}
        defaultName={task.title}
        onClose={() => setShowCreate(false)}
        onCreate={createWorkspace}
      />
    )}
    {showEdit && (
      <EditTaskModal
        task={task}
        stages={stages}
        onClose={() => setShowEdit(false)}
        onSaved={(updated) => {
          setTask(updated);
          setShowEdit(false);
        }}
      />
    )}
    {showDeleteTask && (
      <ConfirmDialog
        danger
        title={`Usunąć task „${task.title}"?`}
        body={
          <>
            Kaskadowo usunięty zostanie task oraz {workspaces.length} workspace
            {workspaces.length === 1 ? "" : "'ów"} — wraz z ich worktree na dysku i historią rozmów z agentem
            (logi terminala + sesje Claude). Tej operacji nie można cofnąć.
          </>
        }
        confirmLabel="Usuń task"
        onCancel={() => setShowDeleteTask(false)}
        onConfirm={async () => {
          await api.deleteTask(task.id, deleteTaskBranches);
          onClose();
        }}
      >
        {workspaces.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
            <input
              type="checkbox"
              checked={deleteTaskBranches}
              onChange={(e) => setDeleteTaskBranches(e.target.checked)}
              className="h-4 w-4 accent-status-exited"
            />
            <span>Usuń także gałęzie wszystkich workspace'ów</span>
          </label>
        )}
      </ConfirmDialog>
    )}
    {showArchive && sel && (
      <ConfirmDialog
        title={`Zarchiwizować workspace „${sel.name}"?`}
        body={
          <>
            Worktree zostanie usunięty z dysku (zwolnienie miejsca), ale historia rozmowy z agentem zostanie zachowana. W każdej chwili możesz <b>Wznów</b> — worktree odtworzy się na tej samej gałęzi, a sesja zostanie podpięta z powrotem.
          </>
        }
        confirmLabel="Archiwizuj"
        onCancel={() => setShowArchive(false)}
        onConfirm={async () => {
          await api.archiveWorkspace(sel.id);
          setShowArchive(false);
          await reload();
        }}
      />
    )}
    {showDelete && sel && (
      <ConfirmDialog
        danger
        title={`Usunąć workspace „${sel.name}"?`}
        body={
          <>
            Worktree zostanie usunięty z dysku, a historia rozmowy z agentem (logi terminala + sesja Claude) — skasowana. Tej operacji nie można cofnąć.
          </>
        }
        confirmLabel="Usuń workspace"
        onCancel={() => setShowDelete(false)}
        onConfirm={async () => {
          await api.deleteWorkspace(sel.id, deleteBranch);
          setShowDelete(false);
          setSelected(null);
          await reload();
        }}
      >
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
          <input type="checkbox" checked={deleteBranch} onChange={(e) => setDeleteBranch(e.target.checked)} className="h-4 w-4 accent-status-exited" />
          <span>
            Usuń także gałąź <span className="font-mono text-text">{sel.branch}</span>
          </span>
        </label>
      </ConfirmDialog>
    )}
    </>
  );
}

function EditTaskModal({
  task,
  stages,
  onClose,
  onSaved,
}: {
  task: Task;
  stages: Stage[];
  onClose: () => void;
  onSaved: (updated: Task) => void;
}) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [stageId, setStageId] = useState(task.stageId);
  const [priority, setPriority] = useState<Priority>(task.priority);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.updateTask(task.id, {
        title: title.trim(),
        description: description.trim(),
        stageId,
        priority,
      });
      onSaved(updated);
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl border border-border bg-bg-elevated p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-base font-semibold tracking-tight">Edytuj task</h2>
        {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}

        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Tytuł</span>
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            placeholder="np. Dodaj logowanie OAuth"
          />
        </label>
        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Opis</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={6}
            className="mt-1 w-full resize-y rounded-lg border border-border bg-bg-panel px-3 py-2 font-mono text-sm outline-none focus:border-accent"
            placeholder="Opis taska…"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="mb-3 block">
            <span className="text-xs font-medium text-text-muted">Status (kolumna)</span>
            <select
              value={stageId}
              onChange={(e) => setStageId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            >
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mb-3 block">
            <span className="text-xs font-medium text-text-muted">Priorytet</span>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as Priority)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIO[p].label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-1 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover disabled:opacity-50">
            Anuluj
          </button>
          <button
            onClick={submit}
            disabled={busy || !title.trim()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? "Zapisuję…" : "Zapisz zmiany"}
          </button>
        </div>
      </div>
    </div>
  );
}

function CreateWorkspaceModal({
  projectId,
  defaultName,
  onClose,
  onCreate,
}: {
  projectId: string;
  defaultName: string;
  onClose: () => void;
  onCreate: (opts: { name?: string; mode?: "new" | "existing"; branch?: string; baseBranch?: string }) => Promise<void>;
}) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [name, setName] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [baseBranch, setBaseBranch] = useState("");
  const [existingBranch, setExistingBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.branches(projectId)
      .then((b) => {
        setBranches(b);
        setExistingBranch((cur) => cur || b[0] || "");
      })
      .catch((e) => setError(e.message));
  }, [projectId]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (mode === "existing") {
        if (!existingBranch) throw new Error("wybierz istniejącą gałąź");
        await onCreate({ mode: "existing", branch: existingBranch, name: name.trim() || undefined });
      } else {
        await onCreate({ mode: "new", name: name.trim() || undefined, baseBranch: baseBranch || undefined });
      }
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl border border-border bg-bg-elevated p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-base font-semibold tracking-tight">Nowy workspace</h2>
        {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}

        {/* segmented control: nowa / istniejąca gałąź */}
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-border bg-bg p-1">
          {(["new", "existing"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                mode === m ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"
              }`}
            >
              {m === "new" ? "Nowa gałąź" : "Istniejąca gałąź"}
            </button>
          ))}
        </div>

        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Nazwa workspace'a (opcjonalnie)</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            placeholder={mode === "new" ? defaultName : existingBranch || "nazwa"}
          />
        </label>

        {mode === "new" ? (
          <label className="mb-2 block">
            <span className="text-xs font-medium text-text-muted">Gałąź bazowa (od której odbije nowa gałąź)</span>
            <select
              value={baseBranch}
              onChange={(e) => setBaseBranch(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 font-mono text-sm outline-none focus:border-accent"
            >
              <option value="">(domyślna projektu)</option>
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="mb-2 block">
            <span className="text-xs font-medium text-text-muted">Istniejąca gałąź (kontynuujesz pracę z jej zmianami)</span>
            <select
              value={existingBranch}
              onChange={(e) => setExistingBranch(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 font-mono text-sm outline-none focus:border-accent"
            >
              {branches.length === 0 && <option value="">(brak gałęzi)</option>}
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
        )}

        <p className="mb-4 mt-1 text-xs text-text-faint">
          {mode === "new"
            ? "Worktree powstanie na nowej gałęzi odbitej od bazowej."
            : "Jeśli gałąź ma już worktree — kontynuujesz pracę w nim. Inaczej powstanie nowy worktree na tej gałęzi z jej dotychczasowymi zmianami."}
        </p>

        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover disabled:opacity-50">
            Anuluj
          </button>
          <button
            onClick={submit}
            disabled={busy || (mode === "existing" && !existingBranch)}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? "Tworzę worktree…" : "Utwórz workspace"}
          </button>
        </div>
      </div>
    </div>
  );
}

function WorkspaceMeta({ workspace }: { workspace: Workspace }) {
  const copy = (text: string) => navigator.clipboard?.writeText(text).catch(() => {});
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-border bg-bg-panel/40 px-4 py-2 text-xs">
      <div className="flex items-center gap-2">
        <span className="text-text-faint">branch</span>
        <button
          onClick={() => copy(workspace.branch)}
          title="Kopiuj nazwę gałęzi"
          className="group flex items-center gap-1.5 rounded-md bg-bg px-2 py-1 font-mono text-text hover:bg-bg-hover"
        >
          <BranchIcon />
          {workspace.branch}
          <CopyIcon />
        </button>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="text-text-faint">worktree</span>
        {workspace.worktreePath ? (
          <button
            onClick={() => copy(workspace.worktreePath!)}
            title="Kopiuj ścieżkę worktree"
            className="group flex min-w-0 items-center gap-1.5 rounded-md bg-bg px-2 py-1 font-mono text-text hover:bg-bg-hover"
          >
            <span className="truncate">{workspace.worktreePath}</span>
            <CopyIcon />
          </button>
        ) : (
          <span className="rounded-md bg-bg px-2 py-1 font-mono text-text-faint">usunięty z dysku (zarchiwizowany)</span>
        )}
      </div>
    </div>
  );
}

function MenuIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function BranchIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent">
      <line x1="6" y1="3" x2="6" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-text-faint opacity-0 transition-opacity group-hover:opacity-100">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 text-sm ${active ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"}`}
    >
      {children}
    </button>
  );
}

function ActionBtn({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md border px-2.5 py-1 text-xs ${
        danger
          ? "border-status-exited/40 text-status-exited hover:bg-status-exited/10"
          : "border-border text-text-muted hover:bg-bg-hover hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}
