import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { BrowseResult } from "../types.ts";
import { useModalKeys } from "./ui.tsx";

// Folder-tree picker for the "repo path" field. Browses real directories on the host
// (this app already runs local git commands against whatever path you point it at — this
// is just a friendlier way to find that path). Selecting a folder that isn't a git repo yet
// is fine: the caller creates one automatically when the project is created.
export function DirectoryBrowser({
  initialPath,
  onSelect,
  onClose,
}: {
  initialPath?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}) {
  const [result, setResult] = useState<BrowseResult | null>(null);
  const [pathInput, setPathInput] = useState(initialPath || "");
  const [newFolder, setNewFolder] = useState("");
  const [loading, setLoading] = useState(false);
  useModalKeys(onClose);

  const load = async (path?: string) => {
    setLoading(true);
    try {
      const r = await api.browse(path);
      setResult(r);
      setPathInput(r.path);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(initialPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onClick={onClose}>
      <div className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-2xl border border-border bg-bg-elevated p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-3 text-base font-semibold tracking-tight">Choose a folder</h2>

        <form
          className="mb-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            load(pathInput);
          }}
        >
          <input
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            className="input flex-1 font-mono text-xs"
            placeholder="/path/to/folder"
          />
          <button type="submit" className="rounded-lg border border-border px-3 py-2 text-sm text-text-muted hover:bg-bg-hover hover:text-text">
            Go
          </button>
        </form>

        {result?.isGitRepo && (
          <div className="mb-2 rounded-md bg-status-running/10 px-2.5 py-1.5 text-xs text-status-running">
            This folder is a git repo — you can select it directly.
          </div>
        )}
        {result && !result.exists && (
          <div className="mb-2 rounded-md bg-status-waiting/10 px-2.5 py-1.5 text-xs text-status-waiting">
            This folder doesn't exist yet — it'll be created when you finish.
          </div>
        )}
        {result?.error && (
          <div className="mb-2 rounded-md bg-status-exited/10 px-2.5 py-1.5 text-xs text-status-exited">{result.error}</div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-border">
          {result?.parent !== null && result?.parent !== undefined && (
            <button
              onClick={() => load(result.parent!)}
              className="flex w-full items-center gap-2 border-b border-border px-3 py-2 text-left text-sm text-text-muted hover:bg-bg-hover"
            >
              <FolderIcon /> ..
            </button>
          )}
          {loading && <div className="px-3 py-4 text-sm text-text-muted">Loading…</div>}
          {!loading && result?.entries.length === 0 && (
            <div className="px-3 py-4 text-sm text-text-faint">No subfolders here.</div>
          )}
          {!loading &&
            result?.entries.map((e) => (
              <button
                key={e.path}
                onClick={() => load(e.path)}
                className="flex w-full items-center gap-2 border-b border-border px-3 py-2 text-left text-sm last:border-b-0 hover:bg-bg-hover"
              >
                <FolderIcon /> <span className="truncate">{e.name}</span>
              </button>
            ))}
        </div>

        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newFolder.trim() || !result) return;
            onSelect(`${result.path.replace(/\/$/, "")}/${newFolder.trim()}`);
          }}
        >
          <input
            value={newFolder}
            onChange={(e) => setNewFolder(e.target.value)}
            className="input flex-1 text-sm"
            placeholder="Or type a new folder name to create it here…"
          />
          <button
            type="submit"
            disabled={!newFolder.trim()}
            className="rounded-lg border border-border px-3 py-2 text-sm text-text-muted hover:bg-bg-hover hover:text-text disabled:opacity-50"
          >
            Use new folder
          </button>
        </form>

        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover">
            Cancel
          </button>
          <button
            onClick={() => result && onSelect(result.path)}
            disabled={!result}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            Select this folder
          </button>
        </div>
      </div>
    </div>
  );
}

function FolderIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-text-faint">
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  );
}
