import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { navigate } from "../router.ts";
import type { Task } from "../types.ts";
import { Btn, ErrorBanner, Help, Tooltip } from "../ui.tsx";
import { ReviewTalk } from "./ReviewTalk.tsx";
import { STATE_LABEL, STATE_TIP, isWaiting, queueNote, teamApi, type Overview, type Waiting } from "./teamApi.ts";

type T = Pick<Waiting, "id" | "autoState" | "autoKind" | "phase" | "prNumber" | "ownerAgentId">;

// The user's decision buttons for a task waiting in the team's cycle.
export function DecisionBar({ t, onDone }: { t: T; onDone: () => void }) {
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (action: "resume" | "finish" | "merged") => {
    setBusy(true);
    setError(null);
    try {
      await teamApi.decide(t.id, action, comment);
      setComment("");
      onDone();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const release = t.autoKind === "release";
  const canResume = !(release && t.phase === "done") && !(t.autoState === "awaiting_merge" && !t.ownerAgentId);
  const canComment = !release && !(t.prNumber && !t.ownerAgentId);
  const merge = t.autoState === "awaiting_merge";
  const label = merge ? "Send back for changes" : release ? "Retry" : comment.trim() || !t.prNumber ? "Resume work" : "Check again";
  return (
    <div className="mt-2">
      {error && <ErrorBanner>{error}</ErrorBanner>}
      <div className="flex flex-wrap items-center gap-2">
        {canComment && (
          <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder={merge ? "What should change?" : "Answer or guidance for the agent…"} className="input !mt-0 min-w-0 flex-1 basis-52" />
        )}
        {canResume && (
          <Btn kind={merge ? "ghost" : "primary"} disabled={busy || (merge && !comment.trim())} onClick={() => act("resume")}>
            {label}
          </Btn>
        )}
        {merge && (
          <Tooltip text="KAO notices a merge by itself within 2 minutes. This only makes it check right away.">
            <Btn kind="primary" disabled={busy} onClick={() => act("merged")}>I merged it</Btn>
          </Tooltip>
        )}
        <Tooltip text="Ends the agents' work on this task in KAO. Changes nothing on GitHub: the PR and issue stay as they are. Not needed after a merge: then the task goes on by itself.">
          <Btn disabled={busy} onClick={() => act("finish")}>Finish</Btn>
        </Tooltip>
      </div>
    </div>
  );
}

export function GithubLinks({ t }: { t: { issueUrl?: string | null; issueNumber?: number | null; prUrl?: string | null; prNumber?: number | null } }) {
  const cls = "text-xs text-accent hover:underline";
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  return (
    <>
      {t.issueUrl && <a className={cls} href={t.issueUrl} target="_blank" rel="noreferrer" onClick={stop}>Issue #{t.issueNumber}</a>}
      {t.prUrl && t.prNumber && <a className={cls} href={t.prUrl} target="_blank" rel="noreferrer" onClick={stop}>PR #{t.prNumber}</a>}
    </>
  );
}

export function StateBadge({ state }: { state: string }) {
  return (
    <Tooltip text={STATE_TIP[state] ?? state}>
      <span className={`rounded-md px-1.5 py-0.5 text-xs ${isWaiting(state) ? "bg-status-waiting/20 text-status-waiting" : "bg-bg text-text-muted"}`}>{STATE_LABEL[state] ?? state}</span>
    </Tooltip>
  );
}

// Cycle bar in the task view — refreshes itself.
export function TaskCycle({ taskId }: { taskId: string }) {
  const [t, setT] = useState<Task | null>(null);
  const load = () => api.getTask(taskId).then(setT).catch(() => {});
  useEffect(() => {
    load();
    const i = setInterval(load, 4000);
    return () => clearInterval(i);
  }, [taskId]);
  if (!t?.autoState) return null;
  return (
    <div className={`border-b px-3 py-2 sm:px-5 ${isWaiting(t.autoState) ? "border-status-waiting/40 bg-status-waiting/10" : "border-border"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <StateBadge state={t.autoState} />
        <GithubLinks t={t} />
        {t.rounds ? <span className="text-xs text-text-faint">rework rounds: {t.rounds}</span> : null}
        {t.waitReason && <span className="max-h-24 overflow-y-auto whitespace-pre-wrap text-sm">{t.waitReason}</span>}
        {t.queue && !t.waitReason && <span className="text-sm text-text-muted">{queueNote(t.queue)}</span>}
      </div>
      {t.autoData?.triageReason && <div className="mt-1 line-clamp-2 text-xs text-text-muted">Triage: {t.autoData.triageReason}</div>}
      <ReviewTalk threads={t.autoData?.threads ?? []} />
      {isWaiting(t.autoState) && <DecisionBar t={{ ...t, autoState: t.autoState, autoKind: t.autoKind!, phase: t.autoData?.phase ?? null, prNumber: t.prNumber ?? null, ownerAgentId: t.ownerAgentId ?? null }} onDone={load} />}
    </div>
  );
}

// Team page (/team): everything waiting for the user across projects, plus the global "stop".
export function TeamView({ o, reload }: { o: Overview | null; reload: () => void }) {
  if (!o) return <div className="flex flex-1 items-center justify-center text-text-muted">Loading…</div>;
  const items = o.waiting;
  const status = !o.activeInstance
    ? "run by another KAO process"
    : o.paused
      ? "stopped"
      : o.usagePausedUntil
        ? `Claude limit until ${new Date(o.usagePausedUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
        : `${o.running} working`;
  return (
    <div className="flex-1 overflow-y-auto p-4">
      <div className="mx-auto max-w-3xl space-y-2">
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-bg-elevated px-4 py-3 text-sm">
          <span className={`h-2 w-2 rounded-full ${o.paused ? "bg-status-exited" : o.running ? "bg-status-running" : "bg-status-idle"}`} />
          <span className="min-w-0 flex-1">Agents: {status}</span>
          <label className="flex items-center gap-2 text-xs text-text-muted">
            Agents at once
            <Help text="How many agents may work at the same time, across all projects. More = faster, but your Claude limit runs out sooner." />
            <select value={o.maxConcurrency} onChange={(e) => teamApi.settings(Number(e.target.value)).then(reload)} className="h-7 rounded-md border border-border bg-bg-panel px-1.5 text-xs text-text">
              {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n}>{n}</option>)}
            </select>
          </label>
          <Tooltip text={o.paused ? "Agents continue from where they stopped." : "Interrupts all agents in all projects. Nothing is lost: they continue after you resume."}><Btn kind={o.paused ? "primary" : "danger"} onClick={() => (o.paused ? teamApi.resume() : teamApi.stop()).then(reload)}>{o.paused ? "Resume all" : "Stop all"}</Btn></Tooltip>
        </div>
        <h1 className="pb-1 text-base font-semibold tracking-tight">Waiting for me</h1>
        {items.length === 0 && <p className="py-10 text-center text-text-muted">Nothing needs your decision.</p>}
        {items.map((t) => (
          <div key={t.id} className="rounded-xl border border-border bg-bg-elevated p-4">
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={() => navigate(`/tasks/${t.id}`)} className="text-left text-sm font-medium hover:underline">
                {t.title}
              </button>
              <StateBadge state={t.autoState} />
              <GithubLinks t={t} />
              <span className="ml-auto text-xs text-text-faint">{t.projectName}</span>
            </div>
            {t.waitReason && <p className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap text-sm text-text-muted">{t.waitReason}</p>}
            <DecisionBar t={t} onDone={reload} />
          </div>
        ))}
      </div>
    </div>
  );
}
