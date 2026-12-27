import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { navigate } from "../router.ts";
import type { Task } from "../types.ts";
import { Btn, ErrorBox } from "../components/ui.tsx";
import { STATE_LABEL, isWaiting, teamApi, type Waiting } from "./teamApi.ts";

type T = Pick<Waiting, "id" | "autoState" | "autoKind" | "phase" | "prNumber" | "ownerAgentId">;

// Przyciski decyzji użytkownika dla taska czekającego w cyklu zespołu.
export function DecisionBar({ t, onDone }: { t: T; onDone: () => void }) {
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (action: "resume" | "finish") => {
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
  const label = merge ? "Odeślij do poprawy" : release ? "Ponów" : comment.trim() || !t.prNumber ? "Wznów pracę" : "Sprawdź ponownie";
  return (
    <div className="mt-2">
      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="flex flex-wrap items-center gap-2">
        {canComment && (
          <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder={merge ? "Co poprawić?" : "Odpowiedź lub wskazówka dla agenta…"} className="input !mt-0 min-w-0 flex-1 basis-52" />
        )}
        {canResume && (
          <Btn kind={merge ? "ghost" : "primary"} disabled={busy || (merge && !comment.trim())} onClick={() => act("resume")}>
            {label}
          </Btn>
        )}
        <Btn disabled={busy} onClick={() => act("finish")} title="Kończy task w KAO. Nie zmienia nic na GitHubie.">
          Zakończ
        </Btn>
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
    <span className={`rounded-md px-1.5 py-0.5 text-xs ${isWaiting(state) ? "bg-status-waiting/20 text-status-waiting" : "bg-bg text-text-muted"}`}>{STATE_LABEL[state] ?? state}</span>
  );
}

// Pasek cyklu w widoku taska — odświeża się sam.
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
        {t.rounds ? <span className="text-xs text-text-faint">rundy poprawek: {t.rounds}</span> : null}
        {t.waitReason && <span className="max-h-24 overflow-y-auto whitespace-pre-wrap text-sm">{t.waitReason}</span>}
      </div>
      {t.autoData?.triageReason && <div className="mt-1 line-clamp-2 text-xs text-text-muted">Triage: {t.autoData.triageReason}</div>}
      {isWaiting(t.autoState) && <DecisionBar t={{ ...t, autoState: t.autoState, autoKind: t.autoKind!, phase: t.autoData?.phase ?? null, prNumber: t.prNumber ?? null, ownerAgentId: t.ownerAgentId ?? null }} onDone={load} />}
    </div>
  );
}

export function WaitingView({ items, reload, menu }: { items: Waiting[]; reload: () => void; menu: React.ReactNode }) {
  return (
    <>
      <header className="flex items-center gap-2 border-b border-border bg-bg-elevated/60 px-3 py-3 sm:px-5">
        {menu}
        <h1 className="text-base font-semibold tracking-tight">Czeka na mnie</h1>
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-3xl space-y-2">
          {items.length === 0 && <p className="py-10 text-center text-text-muted">Nic nie wymaga Twojej decyzji.</p>}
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
    </>
  );
}
