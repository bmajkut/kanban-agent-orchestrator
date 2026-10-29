import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { notifyChanged } from "../store.ts";
import type { CleanupResult, CleanupScan, Project } from "../types.ts";
import { ErrorBox, Modal } from "./ui.tsx";

type Selection = { archive: Set<string>; worktrees: Set<string>; branches: Set<string> };

const toggle = (set: Set<string>, key: string) => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

// Finished workspaces, leftover branches and untracked worktrees of one project — reviewed and
// removed in one go. Only what's safe is pre-selected.
export function CleanupModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const [scan, setScan] = useState<CleanupScan | null>(null);
  const [sel, setSel] = useState<Selection>({ archive: new Set(), worktrees: new Set(), branches: new Set() });
  const [results, setResults] = useState<CleanupResult[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setError(null);
    try {
      const s = await api.cleanupScan(project.id);
      setScan(s);
      setSel({
        archive: new Set(s.doneWorkspaces.filter((w) => !w.live).map((w) => w.id)),
        worktrees: new Set(),
        branches: new Set(s.leftoverBranches.filter((b) => b.uniqueCommits === 0).map((b) => b.name)),
      });
    } catch (e) {
      setError(e);
    }
  };
  useEffect(() => {
    load();
  }, [project.id]);

  const count = sel.archive.size + sel.worktrees.size + sel.branches.size;

  const apply = async () => {
    if (!count || busy) return;
    setBusy(true);
    setError(null);
    try {
      setResults(
        await api.cleanupApply(project.id, {
          archive: [...sel.archive],
          removeWorktrees: [...sel.worktrees],
          deleteBranches: [...sel.branches],
        }),
      );
      notifyChanged();
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const nothing = scan && !scan.doneWorkspaces.length && !scan.orphanWorktrees.length && !scan.leftoverBranches.length;
  const failed = results?.filter((r) => !r.ok) ?? [];
  const succeeded = (results?.length ?? 0) - failed.length;

  return (
    <Modal title={`Clean up ${project.name}`} onClose={onClose} onSubmit={apply} wide>
      {!scan && !error && <p className="mb-4 text-sm text-text-muted">Looking for leftovers…</p>}
      {nothing && <p className="mb-4 text-sm text-text-muted">Nothing to clean up.</p>}

      {results && (
        <div className="mb-3 rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm">
          {succeeded > 0 && <div className="text-status-running">Done: {succeeded}</div>}
          {failed.map((r) => (
            <div key={`${r.kind}:${r.item}`} className="text-status-exited">
              <span className="font-mono">{r.item}</span> — {r.error}
            </div>
          ))}
        </div>
      )}

      {scan && scan.doneWorkspaces.length > 0 && (
        <Section
          title="Finished workspaces"
          hint="Still active, but their tasks are in the last column. Archiving removes the worktree and keeps the branch and the conversation."
        >
          {scan.doneWorkspaces.map((w) => (
            <Row key={w.id} checked={sel.archive.has(w.id)} onChange={() => setSel((s) => ({ ...s, archive: toggle(s.archive, w.id) }))}>
              <span className="truncate">{w.name}</span>
              {w.taskTitle !== w.name && <span className="truncate text-xs text-text-faint">{w.taskTitle}</span>}
              {w.live && <span className="ml-auto flex-shrink-0 text-xs text-status-waiting">agent running</span>}
            </Row>
          ))}
        </Section>
      )}

      {scan && scan.leftoverBranches.length > 0 && (
        <Section
          title="Leftover branches"
          hint={`Local branches made for tasks here that no workspace uses anymore. Selected: those with no commits of their own${
            scan.baseRef ? ` (compared with ${scan.baseRef})` : ""
          }.`}
        >
          {scan.leftoverBranches.map((b) => (
            <Row key={b.name} checked={sel.branches.has(b.name)} onChange={() => setSel((s) => ({ ...s, branches: toggle(s.branches, b.name) }))}>
              <span className="truncate font-mono text-xs">{b.name}</span>
              <span className={`ml-auto flex-shrink-0 text-xs ${b.uniqueCommits === 0 ? "text-text-faint" : "text-status-waiting"}`}>
                {b.uniqueCommits === 0
                  ? "no own commits"
                  : b.uniqueCommits < 0
                    ? "couldn't compare"
                    : `${b.uniqueCommits} commit${b.uniqueCommits === 1 ? "" : "s"} not in ${scan.baseRef ?? "the base"}`}
              </span>
            </Row>
          ))}
        </Section>
      )}

      {scan && scan.orphanWorktrees.length > 0 && (
        <Section
          title="Untracked worktrees"
          hint="Folders in .worktrees that no workspace knows about — left by a deleted workspace, a crash, or created by an agent. Check them before removing; their branches are kept."
        >
          {scan.orphanWorktrees.map((wt) => (
            <Row key={wt.path} checked={sel.worktrees.has(wt.path)} onChange={() => setSel((s) => ({ ...s, worktrees: toggle(s.worktrees, wt.path) }))}>
              <span className="min-w-0 truncate font-mono text-xs">{wt.path}</span>
              {wt.branch && <span className="flex-shrink-0 font-mono text-xs text-text-faint">{wt.branch}</span>}
              {wt.dirty && <span className="ml-auto flex-shrink-0 text-xs text-status-exited">uncommitted changes</span>}
            </Row>
          ))}
        </Section>
      )}

      <ErrorBox error={error} />
      <div className="mt-1 flex justify-end gap-2">
        <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover">
          Close
        </button>
        {scan && !nothing && (
          <button onClick={apply} disabled={!count || busy} className="btn-primary">
            {busy ? "Cleaning up…" : `Clean up selected (${count})`}
          </button>
        )}
      </div>
    </Modal>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="mb-4">
      <div className="text-sm font-medium text-text">{title}</div>
      <div className="mb-1.5 text-xs text-text-faint">{hint}</div>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

function Row({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm hover:border-border-strong">
      <input type="checkbox" checked={checked} onChange={onChange} className="h-4 w-4 flex-shrink-0 accent-accent" />
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
    </label>
  );
}
