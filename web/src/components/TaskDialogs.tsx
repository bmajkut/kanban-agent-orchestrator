import { useEffect, useState } from "react";
import { api, ApiError } from "../api.ts";
import { notifyChanged } from "../store.ts";
import type { Branches, CreateWorkspaceOpts, Priority, Project, Stage, Task, Workspace, WorkspaceMode } from "../types.ts";
import { useAgentTypes } from "../useAgentTypes.ts";
import { ErrorBox, Field, Modal, ModalActions, PRIORITIES, Segmented } from "../ui.tsx";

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
  const [error, setError] = useState<unknown>(null);

  const submit = async () => {
    if (!title.trim() || busy) return;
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
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  return (
    <Modal
      onClose={() => !busy && onClose()}
      onSubmit={submit}
      title="Edit task"
      footer={<ModalActions onClose={onClose} onSubmit={submit} disabled={busy || !title.trim()} label={busy ? "Saving…" : "Save changes"} />}
    >
      <Field label="Title">
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} className="input" placeholder="e.g. Add OAuth login" />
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
          <select value={stageId} onChange={(e) => setStageId(e.target.value)} className="input">
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)} className="input">
            {PRIORITIES.map(({ value: p, label }) => (
              <option key={p} value={p}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ErrorBox error={error} />
    </Modal>
  );
}

const MODE_HINT: Record<WorkspaceMode, string> = {
  new: "A new branch named after the workspace, starting from the base branch.",
  existing: "Continue on an existing branch — earlier work or a colleague's PR. A remote branch gets a local branch that tracks it.",
  detached: "Checks out a ref without creating a branch — for reviews and experiments. The agent can still create a branch itself.",
  scratch: "An empty folder without git — for work that doesn't touch this repository.",
};

export function CreateWorkspaceModal({
  task,
  project,
  onClose,
  onCreated,
}: {
  task: Task;
  project: Project;
  onClose: () => void;
  onCreated: (w: Workspace) => void;
}) {
  const repo = project.hasRepo;
  const agentTypes = useAgentTypes();
  const [mode, setMode] = useState<WorkspaceMode>(repo ? "new" : "scratch");
  const [name, setName] = useState("");
  const [base, setBase] = useState("");
  const [branch, setBranch] = useState("");
  const [ref, setRef] = useState("");
  const [branches, setBranches] = useState<Branches>({ local: [], remote: [] });
  const [fetching, setFetching] = useState(false);
  const [agentType, setAgentType] = useState(project.defaultAgentType);
  const [startNow, setStartNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (repo) api.branches(project.id).then(setBranches, setError);
  }, [project.id, repo]);

  const fetchNow = async () => {
    setFetching(true);
    setError(null);
    try {
      setBranches(await api.fetch(project.id));
    } catch (e) {
      setError(e);
    } finally {
      setFetching(false);
    }
  };

  const valid = mode !== "existing" || !!branch.trim();

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const opts: CreateWorkspaceOpts = { mode, name: name.trim() || undefined, agentType, start: startNow };
      if (mode === "new" && base.trim()) opts.baseBranch = base.trim();
      if (mode === "existing") opts.branch = branch.trim();
      if (mode === "detached" && ref.trim()) opts.branch = ref.trim();
      const w = await api.createWorkspace(task.id, opts);
      notifyChanged();
      onCreated(w);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  const enableLongPaths = async () => {
    try {
      await api.enableLongPaths(project.id);
      await submit();
    } catch (e) {
      setError(e);
    }
  };

  const defaultBase = project.baseFromRemote ? `origin/${project.defaultBranch}` : project.defaultBranch ?? "";
  const selectedAgent = agentTypes.find((a) => a.id === agentType);
  const allBranches = [...branches.local, ...branches.remote];

  return (
    <Modal
      title="New workspace"
      onClose={() => !busy && onClose()}
      onSubmit={submit}
      footer={
        <ModalActions
          onClose={onClose}
          onSubmit={submit}
          disabled={busy || !valid}
          label={busy ? (mode === "scratch" ? "Creating…" : "Creating worktree…") : "Create workspace"}
        />
      }
    >
      {repo ? (
        <Segmented<WorkspaceMode>
          value={mode}
          onChange={setMode}
          options={[
            { value: "new", label: "New branch" },
            { value: "existing", label: "Existing" },
            { value: "detached", label: "No branch" },
            { value: "scratch", label: "No git" },
          ]}
        />
      ) : (
        <p className="mb-3 text-xs text-text-faint">This project has no repository — the workspace is an empty folder.</p>
      )}
      {repo && <p className="-mt-2 mb-3 text-xs text-text-faint">{MODE_HINT[mode]}</p>}

      <datalist id="ws-branches">
        {allBranches.map((b) => (
          <option key={b} value={b} />
        ))}
      </datalist>

      {mode === "existing" && (
        <BranchField label="Branch" value={branch} onChange={setBranch} placeholder="type to search local and origin/… branches" onFetch={fetchNow} fetching={fetching} />
      )}
      {mode === "detached" && <BranchField label="Check out" value={ref} onChange={setRef} placeholder={defaultBase} onFetch={fetchNow} fetching={fetching} />}

      <Field label="Name" hint={mode === "new" ? "Also the branch name (with the project's prefix)." : undefined}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={mode === "existing" && branch ? branch : task.title} className="input" />
      </Field>

      {mode === "new" && <BranchField label="Base branch" value={base} onChange={setBase} placeholder={defaultBase} onFetch={fetchNow} fetching={fetching} />}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Agent" hint={selectedAgent && !selectedAgent.supportsResume ? "Can't resume its conversation after a stop." : undefined}>
          <select value={agentType} onChange={(e) => setAgentType(e.target.value)} className="input">
            {(agentTypes.length ? agentTypes : [{ id: agentType, label: agentType, supportsResume: true }]).map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
        <label className="mb-3 flex cursor-pointer items-center gap-2.5 self-end pb-2.5 text-sm">
          <input type="checkbox" checked={startNow} onChange={(e) => setStartNow(e.target.checked)} className="h-4 w-4 accent-accent" />
          Start the agent right away
        </label>
      </div>

      <ErrorBox error={error}>
        {error instanceof ApiError && error.code === "LONG_PATHS" && (
          <button onClick={enableLongPaths} className="btn-secondary">
            Enable long paths and retry
          </button>
        )}
      </ErrorBox>
    </Modal>
  );
}

function BranchField({
  label,
  value,
  onChange,
  placeholder,
  onFetch,
  fetching,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  onFetch: () => void;
  fetching: boolean;
}) {
  return (
    <Field label={label}>
      <div className="mt-1 flex gap-2">
        <input list="ws-branches" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="input mt-0 font-mono" />
        <button type="button" onClick={onFetch} disabled={fetching} title="git fetch — refresh the remote branches" className="btn-secondary mt-0 flex-shrink-0">
          {fetching ? "Fetching…" : "Fetch"}
        </button>
      </div>
    </Field>
  );
}
