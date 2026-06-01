import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { DiffFile } from "../types.ts";

function DiffPatch({ patch }: { patch: string }) {
  const lines = patch.split("\n");
  return (
    <pre className="overflow-x-auto font-mono text-xs leading-5">
      {lines.map((line, i) => {
        let cls = "text-text-muted";
        if (line.startsWith("+") && !line.startsWith("+++")) cls = "bg-status-running/10 text-status-running";
        else if (line.startsWith("-") && !line.startsWith("---")) cls = "bg-status-exited/10 text-status-exited";
        else if (line.startsWith("@@")) cls = "text-accent";
        else if (line.startsWith("diff ") || line.startsWith("index ") || line.startsWith("+++") || line.startsWith("---"))
          cls = "text-text-faint";
        return (
          <div key={i} className={`px-3 ${cls}`}>
            {line || " "}
          </div>
        );
      })}
    </pre>
  );
}

export function DiffView({ workspaceId }: { workspaceId: string }) {
  const [files, setFiles] = useState<DiffFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const load = () => {
    setError(null);
    api
      .diff(workspaceId)
      .then((f) => {
        setFiles(f);
        setOpen(Object.fromEntries(f.slice(0, 5).map((x) => [x.path, true])));
      })
      .catch((e) => setError(e.message));
  };

  useEffect(load, [workspaceId]);

  if (error) return <div className="p-4 text-status-exited">{error}</div>;
  if (!files) return <div className="p-4 text-text-muted">Ładowanie diffa…</div>;
  if (files.length === 0)
    return <div className="p-8 text-center text-text-muted">Brak zmian względem gałęzi bazowej.</div>;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-4 py-2 text-xs text-text-muted">
        <span>{files.length} zmienionych plików</span>
        <button onClick={load} className="rounded px-2 py-1 hover:bg-bg-hover">
          Odśwież
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {files.map((f) => (
          <div key={f.path} className="border-b border-border">
            <button
              onClick={() => setOpen((o) => ({ ...o, [f.path]: !o[f.path] }))}
              className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-bg-hover"
            >
              <span className="w-4 text-text-faint">{open[f.path] ? "▾" : "▸"}</span>
              <StatusBadge status={f.status} />
              <span className="font-mono text-text">{f.path}</span>
              <span className="ml-auto font-mono text-xs">
                <span className="text-status-running">+{f.additions}</span>{" "}
                <span className="text-status-exited">-{f.deletions}</span>
              </span>
            </button>
            {open[f.path] && (f.binary ? <div className="px-6 py-2 text-xs text-text-faint">plik binarny</div> : <DiffPatch patch={f.patch} />)}
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    A: "bg-status-running/20 text-status-running",
    untracked: "bg-status-running/20 text-status-running",
    M: "bg-status-waiting/20 text-status-waiting",
    D: "bg-status-exited/20 text-status-exited",
    R: "bg-accent/20 text-accent",
  };
  const label: Record<string, string> = { A: "A", untracked: "U", M: "M", D: "D", R: "R" };
  return <span className={`rounded px-1.5 text-xs font-medium ${map[status] || "bg-bg-hover text-text-muted"}`}>{label[status] || status}</span>;
}
