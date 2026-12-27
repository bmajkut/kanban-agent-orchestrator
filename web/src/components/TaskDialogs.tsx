import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Task, Stage, Priority } from "../types.ts";
import { useAgentTypes } from "../useAgentTypes.ts";
import { ErrorBanner, Field, Modal, ModalActions, PRIORITIES } from "../ui.tsx";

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
    <Modal
      onClose={() => !busy && onClose()}
      title="Edit task"
      footer={<ModalActions onClose={onClose} onSubmit={submit} disabled={busy || !title.trim()} label={busy ? "Saving…" : "Save changes"} />}
    >
        {error && <ErrorBanner>{error}</ErrorBanner>}

        <Field label="Title">
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="input"
            placeholder="e.g. Add OAuth login"
          />
        </Field>
        <Field label="Description" tip="Only affects new workspaces — existing sessions already got their first prompt.">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={6}
            className="input resize-y font-mono"
            placeholder="Task description…"
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Status (column)">
            <select
              value={stageId}
              onChange={(e) => setStageId(e.target.value)}
              className="input"
            >
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as Priority)}
              className="input"
            >
              {PRIORITIES.map(({ value: p, label }) => (
                <option key={p} value={p}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>

    </Modal>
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
    <Modal
      onClose={() => !busy && onClose()}
      title="New workspace"
      footer={<ModalActions onClose={onClose} onSubmit={submit} disabled={busy || (mode === "existing" && !existingBranch)} label={busy ? "Creating worktree…" : "Create workspace"} />}
    >
        {error && <ErrorBanner>{error}</ErrorBanner>}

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

        <Field label="Workspace name (optional)">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="input"
            placeholder={mode === "new" ? defaultName : existingBranch || "name"}
          />
          <span className="mt-1 block text-xs text-text-faint">
            {mode === "new" ? "Also used as the new branch name (slugified)." : "Just a display label for this workspace."}
          </span>
        </Field>

        <Field label="Agent">
          <select
            value={agentType}
            onChange={(e) => setAgentType(e.target.value)}
            className="input"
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
        </Field>

        {mode === "new" ? (
          <Field label="Base branch">
            <select
              value={baseBranch}
              onChange={(e) => setBaseBranch(e.target.value)}
              className="input font-mono"
            >
              <option value="">(project default)</option>
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label="Existing branch">
            <select
              value={existingBranch}
              onChange={(e) => setExistingBranch(e.target.value)}
              className="input font-mono"
            >
              {branches.length === 0 && <option value="">(no branches)</option>}
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </Field>
        )}

        <p className="min-h-12 text-xs text-text-faint">
          {mode === "new"
            ? "The worktree will be created on a new branch forked from the base branch."
            : "If the branch already has a worktree — you'll continue work in it. Otherwise a new worktree will be created on this branch with its existing changes."}
        </p>

    </Modal>
  );
}
