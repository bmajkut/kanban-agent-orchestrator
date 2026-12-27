import { useEffect, useState } from "react";
import { navigate } from "../router.ts";
import type { Stage } from "../types.ts";
import { Btn, ErrorBanner, Field, Modal } from "../ui.tsx";
import { teamApi, type Automation, type ForeignPr, type Issue } from "./teamApi.ts";

const NUMS: [keyof Automation, string][] = [
  ["maxRounds", "Rework rounds per PR"],
  ["maxOpenPrs", "Open agent PRs"],
  ["maxIssuesPerRun", "Issues per test run"],
  ["releaseMinPrs", "Release after N PRs"],
  ["releaseMaxAgeH", "…or after N hours"],
];
const STAGES: [keyof Automation, string][] = [
  ["stageTodo", "To do"],
  ["stageProgress", "In progress"],
  ["stageReview", "Review and testing"],
  ["stageDone", "Done"],
];

export function AutomationModal({ projectId, stages, onClose, onChanged }: { projectId: string; stages: Stage[]; onClose: () => void; onChanged: () => void }) {
  const [a, setA] = useState<Automation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    teamApi.automation(projectId).then(setA).catch((e) => setError(e.message));
  }, [projectId]);
  // What is already open on GitHub — asked only while automation is off.
  const [existing, setExisting] = useState<{ issues: number; prs: number } | null>(null);
  const [take, setTake] = useState({ existingIssues: false, existingPrs: false });
  const off = a?.enabled === false;
  useEffect(() => {
    if (off) teamApi.existing(projectId).then(setExisting).catch((e) => setError(e.message));
  }, [projectId, off]);
  const set = (v: Partial<Automation>) => setA((x) => (x ? { ...x, ...v } : x));
  const save = () => {
    const v: any = {};
    for (const [k] of [...NUMS, ...STAGES]) if (a![k] !== null) v[k] = a![k];
    for (const k of ["stagingDeployCommand", "stagingUrl", "healthcheckUrl", "trustedAuthors"] as const) v[k] = a![k];
    return teamApi.saveAutomation(projectId, v);
  };
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await fn();
      setA(await teamApi.automation(projectId));
      setNote(msg);
      onChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!a) return <Modal title="Automation" onClose={onClose}>{error ? <ErrorBanner>{error}</ErrorBanner> : "Loading…"}</Modal>;
  return (
    <Modal wide title="Project automation" onClose={onClose}>
      {error && <ErrorBanner>{error}</ErrorBanner>}
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-bg-panel p-3">
        <span className={`h-2 w-2 rounded-full ${a.enabled ? "bg-status-running" : "bg-status-idle"}`} />
        <div className="min-w-0 flex-1 text-sm">
          {a.enabled ? <>On for <b>{a.repo}</b></> : "Off — agents are not working"}
          {a.lastSyncAt && <div className="text-xs text-text-faint">Last sync: {new Date(a.lastSyncAt).toLocaleString()}</div>}
          {a.lastError && <div className="text-xs text-status-exited">{a.lastError}</div>}
        </div>
        {a.enabled ? (
          <>
            <Btn disabled={busy} onClick={() => act(() => teamApi.sync(projectId), "Synced")}>Sync now</Btn>
            <Btn disabled={busy || !a.stagingDeployCommand || !a.stagingUrl} onClick={() => act(() => teamApi.release(projectId), "Release created")}>Release to staging</Btn>
            <Btn kind="danger" disabled={busy} onClick={() => act(() => teamApi.disable(projectId), "Turned off")}>Turn off</Btn>
          </>
        ) : (
          <Btn kind="primary" disabled={busy || !existing} onClick={() => act(async () => { await save(); await teamApi.enable(projectId, take); }, "Turned on")}>Turn on</Btn>
        )}
      </div>

      {off && existing && existing.issues + existing.prs > 0 && (
        <fieldset className="mb-4 rounded-lg border border-border p-3 text-sm">
          <legend className="px-1 text-xs text-text-muted">Already open on GitHub</legend>
          {existing.issues > 0 && (
            <label className="flex items-center gap-2 py-0.5">
              <input type="checkbox" checked={take.existingIssues} onChange={(e) => setTake({ ...take, existingIssues: e.target.checked })} className="accent-accent" />
              Send open issues to triage ({existing.issues})
            </label>
          )}
          {existing.prs > 0 && (
            <label className="flex items-center gap-2 py-0.5">
              <input type="checkbox" checked={take.existingPrs} onChange={(e) => setTake({ ...take, existingPrs: e.target.checked })} className="accent-accent" />
              Review open PRs and comment on them ({existing.prs})
            </label>
          )}
          <p className="mt-1 text-xs text-text-faint">Everything new is picked up automatically. You can also send the rest one by one from "Issues".</p>
        </fieldset>
      )}

      <h3 className="mb-2 text-sm font-semibold">Board stages</h3>
      <div className="grid gap-x-3 sm:grid-cols-4">
        {STAGES.map(([k, label]) => (
          <Field key={k} label={label}>
            <select value={(a[k] as string) ?? ""} onChange={(e) => set({ [k]: e.target.value })} className="input">
              <option value="" disabled>choose</option>
              {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        ))}
      </div>

      <h3 className="mb-2 mt-2 text-sm font-semibold">Staging</h3>
      <Field label="Deploy command" hint="Runs in a directory with the version being released. Available: $KAO_VERSION and $KAO_SHA. Release and Tester do not work without a command and URL.">
        <input value={a.stagingDeployCommand} onChange={(e) => set({ stagingDeployCommand: e.target.value })} className="input font-mono" placeholder="./deploy-staging.sh" />
      </Field>
      <div className="grid gap-x-3 sm:grid-cols-2">
        <Field label="Staging URL"><input value={a.stagingUrl} onChange={(e) => set({ stagingUrl: e.target.value })} className="input font-mono" placeholder="https://staging.example.com" /></Field>
        <Field label="Healthcheck (optional)"><input value={a.healthcheckUrl} onChange={(e) => set({ healthcheckUrl: e.target.value })} className="input font-mono" /></Field>
      </div>

      <h3 className="mb-2 mt-2 text-sm font-semibold">Limits</h3>
      <div className="grid gap-x-3 sm:grid-cols-5">
        {NUMS.map(([k, label]) => (
          <Field key={k} label={label}><input type="number" min={1} value={a[k] as number} onChange={(e) => set({ [k]: Number(e.target.value) })} className="input" /></Field>
        ))}
      </div>
      <Field label="Additional trusted GitHub authors" hint={`Comma separated. Your account${a.login ? ` (${a.login})` : ""} is always trusted. Agents have full access to this server, so add only people you fully trust.`}>
        <input value={a.trustedAuthors} onChange={(e) => set({ trustedAuthors: e.target.value })} className="input" />
      </Field>
      <div className="flex items-center justify-end gap-2">
        {note && <span className="mr-auto text-sm text-status-running">{note}</span>}
        <Btn onClick={onClose}>Close</Btn>
        <Btn kind="primary" disabled={busy} onClick={() => act(save, "Saved")}>Save</Btn>
      </div>
    </Modal>
  );
}

const TRIAGE: Record<string, [string, string]> = {
  none: ["not triaged", "text-text-faint"],
  queued: ["in triage", "text-accent"],
  accepted: ["accepted", "text-status-running"],
  declined: ["declined", "text-status-waiting"],
  closed: ["closed", "text-text-faint"],
  error: ["triage failed", "text-status-exited"],
};

export function IssuesModal({ projectId, enabled, onClose, onChanged }: { projectId: string; enabled: boolean; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<{ issues: Issue[]; foreignPrs: ForeignPr[] } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [hint, setHint] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => teamApi.issues(projectId).then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [projectId]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setHint("");
      setOpen(null);
      await load();
      onChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const fresh = data?.issues.filter((i) => i.state === "open" && i.trusted && i.triageStatus === "none").length ?? 0;
  return (
    <Modal wide title="GitHub issues" onClose={onClose}>
      {error && <ErrorBanner>{error}</ErrorBanner>}
      {!enabled && <p className="mb-3 text-sm text-status-waiting">Automation is off — the list is not refreshed.</p>}
      {fresh > 0 && enabled && (
        <div className="mb-3 flex items-center gap-3 rounded-lg border border-border bg-bg-panel p-3 text-sm">
          <span className="flex-1">Issues not triaged: {fresh}</span>
          <Btn disabled={busy} onClick={() => act(() => teamApi.triageAll(projectId))}>Send all to triage</Btn>
        </div>
      )}
      {data && !data.issues.length && <p className="py-6 text-center text-sm text-text-muted">No issues.</p>}
      <div className="space-y-1.5">
        {data?.issues.map((i) => (
          <div key={i.id} className="rounded-lg border border-border bg-bg-panel">
            <button onClick={() => { setOpen(open === i.id ? null : i.id); setHint(""); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm">
              <span className="text-text-faint">#{i.number}</span>
              <span className="min-w-0 flex-1 truncate">{i.title}</span>
              {!i.trusted && <span className="rounded bg-status-exited/15 px-1.5 text-xs text-status-exited">untrusted author</span>}
              <span className={`text-xs ${TRIAGE[i.triageStatus]?.[1]}`}>{TRIAGE[i.triageStatus]?.[0] ?? i.triageStatus}</span>
            </button>
            {open === i.id && (
              <div className="border-t border-border p-3 text-sm">
                {i.triageReason && <p className="mb-2 max-h-60 overflow-y-auto whitespace-pre-wrap text-text-muted">{i.triageReason}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <a href={i.url} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">Open on GitHub ({i.author})</a>
                  {i.taskActive && i.taskId && <Btn onClick={() => navigate(`/tasks/${i.taskId}`)}>Open task</Btn>}
                </div>
                {enabled && i.state === "open" && !i.taskActive && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input value={hint} onChange={(e) => setHint(e.target.value)} className="input !mt-0 min-w-0 flex-1 basis-52" placeholder="Guidance, e.g. do it this way… (optional)" />
                    <Btn disabled={busy || i.triageStatus === "queued"} onClick={() => act(() => teamApi.triage(i.id, hint))}>{i.triageStatus === "none" ? "Send to triage" : "Triage again"}</Btn>
                    <Btn kind="primary" disabled={busy} title="Creates a task right away, skipping the assessment" onClick={() => act(() => teamApi.accept(i.id, hint))}>Implement</Btn>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {!!data?.foreignPrs.length && (
        <>
          <h3 className="mb-2 mt-4 text-sm font-semibold">PRs left out of review</h3>
          {data.foreignPrs.map((p) => (
            <div key={p.number} className="mb-1.5 flex items-center gap-2 rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm">
              <a href={p.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">#{p.number} {p.title} <span className="text-text-faint">({p.author})</span></a>
              <Btn disabled={busy || !enabled} onClick={() => act(() => teamApi.reviewPr(projectId, p.number))}>Request review</Btn>
            </div>
          ))}
        </>
      )}
      <div className="mt-4 flex justify-end"><Btn onClick={onClose}>Close</Btn></div>
    </Modal>
  );
}
