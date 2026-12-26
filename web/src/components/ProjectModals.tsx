import { useState } from "react";
import { api } from "../api.ts";
import type { Project } from "../types.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { DirectoryBrowser } from "./DirectoryBrowser.tsx";
import { useAgentTypes } from "../useAgentTypes.ts";
import { ErrorBanner, Field, Modal, ModalActions } from "../ui.tsx";

export function ProjectSettingsModal({
  project,
  onClose,
  onChanged,
}: {
  project: Project;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [name, setName] = useState(project.name);
  const [defaultBranch, setDefaultBranch] = useState(project.defaultBranch);
  const [defaultAgentType, setDefaultAgentType] = useState(project.defaultAgentType);
  const agentTypes = useAgentTypes();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.updateProject(project.id, { name: name.trim(), defaultBranch: defaultBranch.trim(), defaultAgentType });
      onChanged();
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  const remove = async () => {
    setError(null);
    try {
      await api.deleteProject(project.id);
      onChanged();
    } catch (e: any) {
      setConfirmDelete(false);
      setError(e.message);
    }
  };

  return (
    <>
    <Modal onClose={onClose} title="Project settings">
      {error && <ErrorBanner>{error}</ErrorBanner>}
      <Field label="Name" hint="Just a label — shown in the top bar and on the board.">
        <input value={name} onChange={(e) => setName(e.target.value)} className="input" />
      </Field>
      <Field label="Repo directory" hint="Fixed at creation time — create a new project to point at a different repo.">
        <input value={project.repoPath} disabled className="input cursor-not-allowed font-mono opacity-60" />
      </Field>
      <Field label="Base branch" hint="Default branch new workspaces in this project branch off from.">
        <input value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} className="input font-mono" />
      </Field>
      <Field label="Default agent" hint="Starting choice for new workspaces in this project — changeable per workspace too.">
        <select value={defaultAgentType} onChange={(e) => setDefaultAgentType(e.target.value)} className="input">
          {(agentTypes.length ? agentTypes : [{ id: defaultAgentType, label: defaultAgentType, supportsResume: false }]).map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="mt-2 flex items-center justify-between">
        <button
          onClick={() => setConfirmDelete(true)}
          disabled={busy}
          className="rounded-lg border border-status-exited/40 px-3 py-2 text-sm text-status-exited transition-colors hover:bg-status-exited/10 disabled:opacity-50"
        >
          Delete project
        </button>
        <div className="flex gap-2">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover">
            Cancel
          </button>
          <button
            onClick={save}
            disabled={busy || !name.trim()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            Save
          </button>
        </div>
      </div>
    </Modal>
    {confirmDelete && (
      <ConfirmDialog
        danger
        title={`Delete project "${project.name}"?`}
        body={
          <>
            The worktrees of every workspace in this project will be removed from disk, and its tasks will be deleted. This action cannot be undone.
          </>
        }
        confirmLabel="Delete project"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={remove}
      />
    )}
    </>
  );
}

function isRepoUrl(input: string): boolean {
  const s = input.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^[\w.-]+@[\w.-]+:/.test(s);
}

// `clone` = opened from "Clone from git URL" — same form, just framed around pasting a URL.
export function NewProjectModal({
  onClose,
  onCreated,
  clone = false,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
  clone?: boolean;
}) {
  const [name, setName] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [defaultAgentType, setDefaultAgentType] = useState("claude");
  const agentTypes = useAgentTypes();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("Creating…");
  const [showBrowser, setShowBrowser] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      let path = repoPath.trim();
      let branch = defaultBranch;
      if (isRepoUrl(path)) {
        // A git URL → clone it; the clone's actual checked-out branch wins over the "main" default.
        setBusyLabel("Cloning…");
        const cloned = await api.cloneRepo({ url: path, name });
        path = cloned.repoPath;
        branch = cloned.defaultBranch;
      } else if (!path) {
        // No path given → create a fresh repo for this project automatically.
        path = (await api.initRepo({ name, defaultBranch })).repoPath;
      } else {
        // Local path given but not (yet) a git repo → initialize one there first.
        const info = await api.browse(path);
        if (!info.isGitRepo) await api.initRepo({ path, defaultBranch });
      }
      const p = await api.createProject({ name, repoPath: path, defaultBranch: branch, defaultAgentType });
      onCreated(p.id);
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <>
    <Modal onClose={onClose} title={clone ? "Clone from git URL" : "New project"}>
      {error && <ErrorBanner>{error}</ErrorBanner>}
      <Field label="Name" hint="Just a label — shown in the top bar and on the board." required>
        <input value={name} onChange={(e) => setName(e.target.value)} className="input" placeholder="My project" />
      </Field>
      <Field
        label="Repo path or URL"
        hint="Local path to an existing repo, a git URL to clone (https:// or git@…), or leave empty to create a new repo automatically."
      >
        <div className="mt-1 flex gap-2">
          <input
            value={repoPath}
            onChange={(e) => setRepoPath(e.target.value)}
            className="input mt-0 font-mono"
            autoFocus={clone}
            placeholder={clone ? "https://github.com/user/repo.git or git@…" : "leave empty, or paste a path / git URL"}
          />
          <button
            type="button"
            onClick={() => setShowBrowser(true)}
            className="mt-0 flex-shrink-0 rounded-lg border border-border px-3 py-2 text-sm text-text-muted hover:bg-bg-hover hover:text-text"
          >
            Browse…
          </button>
        </div>
      </Field>
      <Field
        label="Base branch"
        hint={isRepoUrl(repoPath) ? "Ignored when cloning — the repo's own default branch is used instead." : "Branch new workspaces will branch off from by default."}
        required={!isRepoUrl(repoPath)}
      >
        <input
          value={defaultBranch}
          onChange={(e) => setDefaultBranch(e.target.value)}
          disabled={isRepoUrl(repoPath)}
          className="input font-mono disabled:cursor-not-allowed disabled:opacity-50"
        />
      </Field>
      <Field label="Default agent" hint="Starting choice for new workspaces in this project — changeable per workspace too." required>
        <select value={defaultAgentType} onChange={(e) => setDefaultAgentType(e.target.value)} className="input">
          {(agentTypes.length ? agentTypes : [{ id: "claude", label: "Claude Code", supportsResume: true }]).map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </Field>
      <ModalActions
        onClose={onClose}
        onSubmit={submit}
        disabled={busy || !name.trim() || (!isRepoUrl(repoPath) && !defaultBranch.trim())}
        label={busy ? busyLabel : "Create"}
      />
    </Modal>
    {showBrowser && (
      <DirectoryBrowser
        initialPath={repoPath || undefined}
        onClose={() => setShowBrowser(false)}
        onSelect={(p) => {
          setRepoPath(p);
          setShowBrowser(false);
        }}
      />
    )}
    </>
  );
}

