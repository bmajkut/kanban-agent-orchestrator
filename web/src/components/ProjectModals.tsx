import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { notifyChanged } from "../store.ts";
import type { Project, Stage } from "../types.ts";
import { useAgentTypes } from "../useAgentTypes.ts";
import { Btn, ErrorBox, Field, Modal, ModalActions, Segmented } from "../ui.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { DirectoryBrowser } from "./DirectoryBrowser.tsx";

export function isRepoUrl(input: string): boolean {
  const s = input.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^[\w.-]+@[\w.-]+:/.test(s);
}

// What the user typed → a repository: an existing one, a folder to initialize, a URL to clone,
// or (nothing) a new one in the projects directory.
async function resolveRepo(input: string, name: string, defaultBranch: string, onCloning: () => void) {
  const path = input.trim();
  if (isRepoUrl(path)) {
    onCloning();
    return api.cloneRepo({ url: path, name });
  }
  if (!path) return api.initRepo({ name, defaultBranch });
  const info = await api.browse(path);
  if (!info.isGitRepo) return api.initRepo({ path, defaultBranch });
  return { repoPath: path, defaultBranch };
}

function AgentSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const agentTypes = useAgentTypes();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="input">
      {(agentTypes.length ? agentTypes : [{ id: value, label: value, supportsResume: false }]).map((a) => (
        <option key={a.id} value={a.id}>
          {a.label}
        </option>
      ))}
    </select>
  );
}

function RepoInput({ value, onChange, autoFocus, placeholder }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; placeholder?: string }) {
  const [browse, setBrowse] = useState(false);
  return (
    <>
      <div className="mt-1 flex gap-2">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoFocus={autoFocus}
          className="input mt-0 font-mono"
          placeholder={placeholder ?? "leave empty, or paste a path / git URL"}
        />
        <button type="button" onClick={() => setBrowse(true)} className="btn-secondary mt-0 flex-shrink-0">
          Browse…
        </button>
      </div>
      {browse && (
        <DirectoryBrowser
          initialPath={value || undefined}
          onClose={() => setBrowse(false)}
          onSelect={(p) => {
            onChange(p);
            setBrowse(false);
          }}
        />
      )}
    </>
  );
}

function GitOptions({
  prefix,
  setPrefix,
  fromRemote,
  setFromRemote,
}: {
  prefix: string;
  setPrefix: (v: string) => void;
  fromRemote: boolean;
  setFromRemote: (v: boolean) => void;
}) {
  return (
    <>
      <Field label="Branch prefix" hint={`New branches are named ${prefix.trim() || ""}<task-title>, e.g. ${prefix.trim() || ""}fix-login.`}>
        <input value={prefix} onChange={(e) => setPrefix(e.target.value)} className="input font-mono" placeholder="e.g. feature/" />
      </Field>
      <label className="mb-3 flex cursor-pointer items-start gap-2.5 text-sm">
        <input type="checkbox" checked={fromRemote} onChange={(e) => setFromRemote(e.target.checked)} className="mt-0.5 h-4 w-4 accent-accent" />
        <span>
          Start new branches from <span className="font-mono">origin</span>
          <span className="block text-xs text-text-faint">Fetches first, so new work starts from the latest remote state instead of a stale local branch.</span>
        </span>
      </label>
    </>
  );
}

// `clone` = opened from "Clone from git URL" — same form, just framed around pasting a URL.
export function NewProjectModal({
  defaultAgent = "claude",
  clone = false,
  onClose,
  onCreated,
}: {
  defaultAgent?: string;
  clone?: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [kind, setKind] = useState<"git" | "none">("git");
  const [name, setName] = useState("");
  const [repo, setRepo] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [agent, setAgent] = useState(defaultAgent);
  const [prefix, setPrefix] = useState("");
  const [fromRemote, setFromRemote] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const cloning = isRepoUrl(repo);
  const valid = !!name.trim() && (kind === "none" || cloning || !!defaultBranch.trim()) && (!clone || cloning);

  const submit = async () => {
    if (!valid || busy) return;
    setBusy("Creating…");
    setError(null);
    try {
      if (kind === "none") {
        const p = await api.createProject({ name: name.trim(), defaultAgentType: agent });
        return onCreated(p.id);
      }
      const r = await resolveRepo(repo, name.trim(), defaultBranch.trim(), () => setBusy("Cloning…"));
      const p = await api.createProject({
        name: name.trim(),
        repoPath: r.repoPath,
        defaultBranch: r.defaultBranch,
        defaultAgentType: agent,
        branchPrefix: prefix,
        baseFromRemote: fromRemote,
      });
      onCreated(p.id);
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  };

  return (
    <Modal
      onClose={() => !busy && onClose()}
      onSubmit={submit}
      title={clone ? "Clone from git URL" : "New project"}
      footer={<ModalActions onClose={onClose} onSubmit={submit} disabled={!valid || !!busy} label={busy ?? (clone ? "Clone" : "Create")} />}
    >
      {!clone && (
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: "git", label: "Git repository" },
            { value: "none", label: "No repository", title: "Agents work in plain folders — for tasks that don't touch code" },
          ]}
        />
      )}
      <Field label="Name" required>
        <input autoFocus={!clone} value={name} onChange={(e) => setName(e.target.value)} className="input" placeholder="My project" />
      </Field>
      {kind === "git" ? (
        <>
          <Field
            label={clone ? "Git URL" : "Repository path or URL"}
            hint={
              clone
                ? "https:// or git@… — cloned into the projects directory."
                : "A local repository, a folder to turn into one, a git URL to clone — or leave empty to create a new repository."
            }
            required={clone}
          >
            <RepoInput value={repo} onChange={setRepo} autoFocus={clone} placeholder={clone ? "https://github.com/user/repo.git or git@…" : undefined} />
          </Field>
          {!clone && (
            <Field label="Base branch" hint={cloning ? "Taken from the cloned repository." : "The branch new work starts from."} required={!cloning}>
              <input
                value={defaultBranch}
                onChange={(e) => setDefaultBranch(e.target.value)}
                disabled={cloning}
                className="input font-mono disabled:cursor-not-allowed disabled:opacity-50"
              />
            </Field>
          )}
          <GitOptions prefix={prefix} setPrefix={setPrefix} fromRemote={fromRemote} setFromRemote={setFromRemote} />
        </>
      ) : (
        <p className="mb-3 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm text-text-muted">
          Each workspace gets an empty folder of its own — good for research, Jira or Confluence work, writing and planning. You can attach a
          repository later in the project settings.
        </p>
      )}
      <Field label="Default agent" hint="Can be changed for each workspace.">
        <AgentSelect value={agent} onChange={setAgent} />
      </Field>
      <ErrorBox error={error} />
    </Modal>
  );
}

export function ProjectSettingsModal({
  project,
  onClose,
  onChanged,
  onDeleted,
}: {
  project: Project;
  onClose: () => void;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(project.name);
  const [agent, setAgent] = useState(project.defaultAgentType);
  const [defaultBranch, setDefaultBranch] = useState(project.defaultBranch ?? "main");
  const [prefix, setPrefix] = useState(project.branchPrefix);
  const [fromRemote, setFromRemote] = useState(project.baseFromRemote);
  const [attach, setAttach] = useState(false);
  const [repo, setRepo] = useState("");
  const [localBranches, setLocalBranches] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (project.hasRepo) api.branches(project.id).then((b) => setLocalBranches(b.local), () => {});
  }, [project.id, project.hasRepo]);

  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy("Saving…");
    setError(null);
    try {
      const patch: Parameters<typeof api.updateProject>[1] = { name: name.trim(), defaultAgentType: agent };
      if (project.hasRepo) Object.assign(patch, { defaultBranch: defaultBranch.trim(), branchPrefix: prefix, baseFromRemote: fromRemote });
      else if (attach) {
        const r = await resolveRepo(repo, name.trim(), defaultBranch.trim() || "main", () => setBusy("Cloning…"));
        Object.assign(patch, { repoPath: r.repoPath, defaultBranch: r.defaultBranch, branchPrefix: prefix, baseFromRemote: fromRemote });
      }
      await api.updateProject(project.id, patch);
      onChanged();
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  };

  const remove = async () => {
    try {
      await api.deleteProject(project.id);
      notifyChanged();
      onDeleted();
    } catch (e) {
      setConfirmDelete(false);
      setError(e);
    }
  };

  return (
    <>
      <Modal
        onClose={() => !busy && onClose()}
        onSubmit={save}
        title="Project settings"
        size="wide"
        footer={
          <>
            <Btn kind="danger" onClick={() => setConfirmDelete(true)} disabled={!!busy}>
              Delete project
            </Btn>
            <ModalActions onClose={onClose} onSubmit={save} disabled={!!busy || !name.trim()} label={busy ?? "Save"} />
          </>
        }
      >
        <div className="grid gap-x-3 sm:grid-cols-2">
          <Field label="Name">
            <input value={name} onChange={(e) => setName(e.target.value)} className="input" />
          </Field>
          <Field label="Default agent">
            <AgentSelect value={agent} onChange={setAgent} />
          </Field>
        </div>

        {project.hasRepo ? (
          <>
            <Field label="Repository" hint="Can't be changed — existing worktrees live inside it.">
              <input value={project.repoPath ?? ""} disabled className="input cursor-not-allowed font-mono opacity-60" />
            </Field>
            <Field label="Base branch" hint="New work starts from this branch (or from origin's copy of it, see below).">
              {localBranches.length ? (
                <select value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} className="input font-mono">
                  {!localBranches.includes(defaultBranch) && <option value={defaultBranch}>{defaultBranch}</option>}
                  {localBranches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              ) : (
                <input value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} className="input font-mono" />
              )}
            </Field>
            <GitOptions prefix={prefix} setPrefix={setPrefix} fromRemote={fromRemote} setFromRemote={setFromRemote} />
          </>
        ) : attach ? (
          <div className="mb-3 rounded-lg border border-border bg-bg-panel p-3">
            <Field label="Repository path or URL" hint="New workspaces will use it; existing ones stay plain folders.">
              <RepoInput value={repo} onChange={setRepo} />
            </Field>
            {!isRepoUrl(repo) && (
              <Field label="Base branch">
                <input value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} className="input font-mono" />
              </Field>
            )}
            <GitOptions prefix={prefix} setPrefix={setPrefix} fromRemote={fromRemote} setFromRemote={setFromRemote} />
          </div>
        ) : (
          <div className="mb-3 flex items-center gap-3 rounded-lg border border-border bg-bg-panel px-3 py-2.5 text-sm">
            <span className="min-w-0 flex-1 text-text-muted">No repository — agents work in plain folders.</span>
            <button onClick={() => setAttach(true)} className="btn-secondary flex-shrink-0">
              Attach a repository
            </button>
          </div>
        )}

        <StageEditor projectId={project.id} />

        <ErrorBox error={error} />
      </Modal>
      {confirmDelete && (
        <ConfirmDialog
          danger
          title={`Delete project "${project.name}"?`}
          body={
            project.hasRepo
              ? "The worktrees of every workspace in this project are removed from disk and its tasks are deleted. The repository itself is left alone. This action cannot be undone."
              : "The folders of every workspace in this project and its tasks are deleted. This action cannot be undone."
          }
          confirmLabel="Delete project"
          onCancel={() => setConfirmDelete(false)}
          onConfirm={remove}
        />
      )}
    </>
  );
}

// Board columns — changes apply right away.
function StageEditor({ projectId }: { projectId: string }) {
  const [stages, setStages] = useState<Stage[]>([]);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = () => api.listStages(projectId).then(setStages, () => {});
  useEffect(() => {
    load();
  }, [projectId]);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      notifyChanged();
    } catch (e: any) {
      setError(e.message);
    }
    await load();
  };

  // Positions may have gaps or duplicates — always write the whole order.
  const reorder = (order: Stage[]) =>
    run(() => Promise.all(order.map((s, i) => (s.position !== i ? api.updateStage(s.id, { position: i }) : null))));

  const move = (i: number, dir: -1 | 1) => {
    const order = stages.slice();
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    reorder(order);
  };

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    setNewName("");
    run(async () => {
      const s = await api.createStage(projectId, name);
      await Promise.all([...stages, s].map((x, i) => (x.position !== i ? api.updateStage(x.id, { position: i }) : null)));
    });
  };

  return (
    <div className="mb-4">
      <div className="mb-1.5 text-xs font-medium text-text-muted">
        Columns <span className="font-normal text-text-faint">— saved right away; finishing a task in the last one offers to archive its workspaces</span>
      </div>
      <div className="space-y-1">
        {stages.map((s, i) => (
          <div key={s.id} className="flex items-center gap-1">
            <input
              defaultValue={s.name}
              key={`${s.id}:${s.name}`}
              onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== s.name && run(() => api.updateStage(s.id, { name: e.target.value }))}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              className="input mt-0 py-1.5"
            />
            <button onClick={() => move(i, -1)} disabled={i === 0} title="Move earlier (left on the board)" className="btn-ghost px-2 disabled:opacity-30">
              ↑
            </button>
            <button
              onClick={() => move(i, 1)}
              disabled={i === stages.length - 1}
              title="Move later (right on the board)"
              className="btn-ghost px-2 disabled:opacity-30"
            >
              ↓
            </button>
            <button
              onClick={() => run(() => api.deleteStage(s.id))}
              disabled={stages.length <= 1}
              title="Delete column (it must be empty)"
              className="btn-ghost px-2 text-text-faint hover:text-status-exited disabled:opacity-30"
            >
              ✕
            </button>
          </div>
        ))}
        <div className="flex items-center gap-1">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder="New column"
            className="input mt-0 py-1.5"
          />
          <button onClick={add} disabled={!newName.trim()} className="btn-secondary flex-shrink-0 py-1.5">
            Add
          </button>
        </div>
      </div>
      {error && <div className="mt-1.5 text-xs text-status-exited">{error}</div>}
    </div>
  );
}
