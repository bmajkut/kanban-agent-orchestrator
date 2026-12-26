import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Task, Stage, Priority } from "../types.ts";
import { useAgentTypes } from "../useAgentTypes.ts";
import { PRIORITIES } from "../ui.tsx";

export function EditTaskModal({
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
        <h2 className="mb-4 text-base font-semibold tracking-tight">Edit task</h2>
        {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}

        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Title</span>
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            placeholder="e.g. Add OAuth login"
          />
        </label>
        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Description</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={6}
            className="mt-1 w-full resize-y rounded-lg border border-border bg-bg-panel px-3 py-2 font-mono text-sm outline-none focus:border-accent"
            placeholder="Task description…"
          />
          <span className="mt-1 block text-xs text-text-faint">
            Only affects new workspaces — existing sessions already got their first prompt.
          </span>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="mb-3 block">
            <span className="text-xs font-medium text-text-muted">Status (column)</span>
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
            <span className="text-xs font-medium text-text-muted">Priority</span>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as Priority)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            >
              {PRIORITIES.map(({ value: p, label }) => (
                <option key={p} value={p}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-1 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover disabled:opacity-50">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={busy || !title.trim()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function CreateWorkspaceModal({
  projectId,
  defaultName,
  onClose,
  onCreate,
}: {
  projectId: string;
  defaultName: string;
  onClose: () => void;
  onCreate: (opts: { name?: string; mode?: "new" | "existing"; branch?: string; baseBranch?: string; agentType?: string }) => Promise<void>;
}) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [name, setName] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [baseBranch, setBaseBranch] = useState("");
  const [existingBranch, setExistingBranch] = useState("");
  const agentTypes = useAgentTypes();
  const [agentType, setAgentType] = useState("claude");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.branches(projectId)
      .then((b) => {
        setBranches(b);
        setExistingBranch((cur) => cur || b[0] || "");
      })
      .catch((e) => setError(e.message));
    // Pre-fill with the project's default agent — still just a starting point, changeable below.
    api.getProject(projectId).then((p) => setAgentType(p.defaultAgentType)).catch(() => {});
  }, [projectId]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (mode === "existing") {
        if (!existingBranch) throw new Error("select an existing branch");
        await onCreate({ mode: "existing", branch: existingBranch, name: name.trim() || undefined, agentType });
      } else {
        await onCreate({ mode: "new", name: name.trim() || undefined, baseBranch: baseBranch || undefined, agentType });
      }
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  const selectedAgent = agentTypes.find((a) => a.id === agentType);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl border border-border bg-bg-elevated p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-base font-semibold tracking-tight">New workspace</h2>
        {error && <div className="mb-3 rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{error}</div>}

        {/* segmented control: new / existing branch */}
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-border bg-bg p-1">
          {(["new", "existing"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                mode === m ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"
              }`}
            >
              {m === "new" ? "New branch" : "Existing branch"}
            </button>
          ))}
        </div>

        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Workspace name (optional)</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
            placeholder={mode === "new" ? defaultName : existingBranch || "name"}
          />
          <span className="mt-1 block text-xs text-text-faint">
            {mode === "new" ? "Also used as the new branch name (slugified)." : "Just a display label for this workspace."}
          </span>
        </label>

        <label className="mb-3 block">
          <span className="text-xs font-medium text-text-muted">Agent</span>
          <select
            value={agentType}
            onChange={(e) => setAgentType(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
          >
            {(agentTypes.length ? agentTypes : [{ id: "claude", label: "Claude Code", supportsResume: true }]).map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-text-faint">
            Its CLI must be installed and logged in on this machine.
            {selectedAgent && !selectedAgent.supportsResume && " Doesn't yet resume its own conversation after a server restart — each restart starts a fresh session."}
          </span>
        </label>

        {mode === "new" ? (
          <label className="mb-2 block">
            <span className="text-xs font-medium text-text-muted">Base branch (the new branch will fork from this)</span>
            <select
              value={baseBranch}
              onChange={(e) => setBaseBranch(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 font-mono text-sm outline-none focus:border-accent"
            >
              <option value="">(project default)</option>
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="mb-2 block">
            <span className="text-xs font-medium text-text-muted">Existing branch (continue work with its changes)</span>
            <select
              value={existingBranch}
              onChange={(e) => setExistingBranch(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-bg-panel px-3 py-2 font-mono text-sm outline-none focus:border-accent"
            >
              {branches.length === 0 && <option value="">(no branches)</option>}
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
            ? "The worktree will be created on a new branch forked from the base branch."
            : "If the branch already has a worktree — you'll continue work in it. Otherwise a new worktree will be created on this branch with its existing changes."}
        </p>

        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover disabled:opacity-50">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={busy || (mode === "existing" && !existingBranch)}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? "Creating worktree…" : "Create workspace"}
          </button>
        </div>
      </div>
    </div>
  );
}
