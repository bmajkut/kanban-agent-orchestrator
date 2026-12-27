import { useEffect, useState } from "react";
import { navigate } from "../router.ts";
import type { Stage } from "../types.ts";
import { Btn, ErrorBox, Field, Modal } from "../components/ui.tsx";
import { teamApi, type Automation, type ForeignPr, type Issue } from "./teamApi.ts";

const NUMS: [keyof Automation, string][] = [
  ["maxRounds", "Rundy poprawek na PR"],
  ["maxOpenPrs", "Otwarte PR agentów"],
  ["maxIssuesPerRun", "Issues z jednego testu"],
  ["releaseMinPrs", "Wydanie po ilu PR"],
  ["releaseMaxAgeH", "…albo po ilu godzinach"],
];
const STAGES: [keyof Automation, string][] = [
  ["stageTodo", "Do zrobienia"],
  ["stageProgress", "W toku"],
  ["stageReview", "Review i testy"],
  ["stageDone", "Gotowe"],
];

export function AutomationModal({ projectId, stages, onClose, onChanged }: { projectId: string; stages: Stage[]; onClose: () => void; onChanged: () => void }) {
  const [a, setA] = useState<Automation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    teamApi.automation(projectId).then(setA).catch((e) => setError(e.message));
  }, [projectId]);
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
  if (!a) return <Modal title="Automatyzacja" onClose={onClose}>{error ? <ErrorBox>{error}</ErrorBox> : "Ładowanie…"}</Modal>;
  return (
    <Modal wide title="Automatyzacja projektu" onClose={onClose}>
      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-bg-panel p-3">
        <span className={`h-2 w-2 rounded-full ${a.enabled ? "bg-status-running" : "bg-status-idle"}`} />
        <div className="min-w-0 flex-1 text-sm">
          {a.enabled ? <>Włączona dla <b>{a.repo}</b></> : "Wyłączona — agenci nie pracują"}
          {a.lastSyncAt && <div className="text-xs text-text-faint">Ostatnia synchronizacja: {new Date(a.lastSyncAt).toLocaleString("pl")}</div>}
          {a.lastError && <div className="text-xs text-status-exited">{a.lastError}</div>}
        </div>
        {a.enabled ? (
          <>
            <Btn disabled={busy} onClick={() => act(() => teamApi.sync(projectId), "Zsynchronizowano")}>Synchronizuj</Btn>
            <Btn disabled={busy || !a.stagingDeployCommand || !a.stagingUrl} onClick={() => act(() => teamApi.release(projectId), "Utworzono wydanie")}>Wydaj na staging</Btn>
            <Btn kind="danger" disabled={busy} onClick={() => act(() => teamApi.disable(projectId), "Wyłączono")}>Wyłącz</Btn>
          </>
        ) : (
          <Btn kind="primary" disabled={busy} onClick={() => act(async () => { await save(); await teamApi.enable(projectId); }, "Włączono")}>Włącz</Btn>
        )}
      </div>

      <h3 className="mb-2 text-sm font-semibold">Etapy boardu</h3>
      <div className="grid gap-x-3 sm:grid-cols-4">
        {STAGES.map(([k, label]) => (
          <Field key={k} label={label}>
            <select value={(a[k] as string) ?? ""} onChange={(e) => set({ [k]: e.target.value })} className="input">
              <option value="" disabled>wybierz</option>
              {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        ))}
      </div>

      <h3 className="mb-2 mt-2 text-sm font-semibold">Staging</h3>
      <Field label="Komenda wdrożenia" hint="Uruchamiana w katalogu z wydawaną wersją. Dostępne: $KAO_VERSION i $KAO_SHA. Bez komendy i adresu Release i Tester nie pracują.">
        <input value={a.stagingDeployCommand} onChange={(e) => set({ stagingDeployCommand: e.target.value })} className="input font-mono" placeholder="./deploy-staging.sh" />
      </Field>
      <div className="grid gap-x-3 sm:grid-cols-2">
        <Field label="Adres stagingu"><input value={a.stagingUrl} onChange={(e) => set({ stagingUrl: e.target.value })} className="input font-mono" placeholder="https://staging.example.com" /></Field>
        <Field label="Healthcheck (opcjonalnie)"><input value={a.healthcheckUrl} onChange={(e) => set({ healthcheckUrl: e.target.value })} className="input font-mono" /></Field>
      </div>

      <h3 className="mb-2 mt-2 text-sm font-semibold">Limity</h3>
      <div className="grid gap-x-3 sm:grid-cols-5">
        {NUMS.map(([k, label]) => (
          <Field key={k} label={label}><input type="number" min={1} value={a[k] as number} onChange={(e) => set({ [k]: Number(e.target.value) })} className="input" /></Field>
        ))}
      </div>
      <Field label="Dodatkowi zaufani autorzy na GitHubie" hint={`Po przecinku. Twoje konto${a.login ? ` (${a.login})` : ""} jest zaufane zawsze. Agenci mają pełny dostęp do tego serwera, więc dodawaj tylko osoby, którym w pełni ufasz.`}>
        <input value={a.trustedAuthors} onChange={(e) => set({ trustedAuthors: e.target.value })} className="input" />
      </Field>
      <div className="flex items-center justify-end gap-2">
        {note && <span className="mr-auto text-sm text-status-running">{note}</span>}
        <Btn onClick={onClose}>Zamknij</Btn>
        <Btn kind="primary" disabled={busy} onClick={() => act(save, "Zapisano")}>Zapisz</Btn>
      </div>
    </Modal>
  );
}

const TRIAGE: Record<string, [string, string]> = {
  none: ["bez triage", "text-text-faint"],
  queued: ["w triage", "text-accent"],
  accepted: ["zaakceptowane", "text-status-running"],
  declined: ["odłożone", "text-status-waiting"],
  closed: ["zamknięte", "text-text-faint"],
  error: ["błąd triage", "text-status-exited"],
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
    <Modal wide title="Issues z GitHuba" onClose={onClose}>
      {error && <ErrorBox>{error}</ErrorBox>}
      {!enabled && <p className="mb-3 text-sm text-status-waiting">Automatyzacja jest wyłączona — lista się nie odświeża.</p>}
      {fresh > 0 && enabled && (
        <div className="mb-3 flex items-center gap-3 rounded-lg border border-border bg-bg-panel p-3 text-sm">
          <span className="flex-1">Issues bez triage: {fresh}</span>
          <Btn disabled={busy} onClick={() => act(() => teamApi.triageAll(projectId))}>Skieruj wszystkie do triage</Btn>
        </div>
      )}
      {data && !data.issues.length && <p className="py-6 text-center text-sm text-text-muted">Brak issues.</p>}
      <div className="space-y-1.5">
        {data?.issues.map((i) => (
          <div key={i.id} className="rounded-lg border border-border bg-bg-panel">
            <button onClick={() => { setOpen(open === i.id ? null : i.id); setHint(""); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm">
              <span className="text-text-faint">#{i.number}</span>
              <span className="min-w-0 flex-1 truncate">{i.title}</span>
              {!i.trusted && <span className="rounded bg-status-exited/15 px-1.5 text-xs text-status-exited">obcy autor</span>}
              <span className={`text-xs ${TRIAGE[i.triageStatus]?.[1]}`}>{TRIAGE[i.triageStatus]?.[0] ?? i.triageStatus}</span>
            </button>
            {open === i.id && (
              <div className="border-t border-border p-3 text-sm">
                {i.triageReason && <p className="mb-2 max-h-60 overflow-y-auto whitespace-pre-wrap text-text-muted">{i.triageReason}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <a href={i.url} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">Otwórz na GitHubie ({i.author})</a>
                  {i.taskActive && i.taskId && <Btn onClick={() => navigate(`/tasks/${i.taskId}`)}>Otwórz task</Btn>}
                </div>
                {enabled && i.state === "open" && !i.taskActive && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input value={hint} onChange={(e) => setHint(e.target.value)} className="input !mt-0 min-w-0 flex-1 basis-52" placeholder="Wskazówka, np. zrób to w ten sposób… (opcjonalnie)" />
                    <Btn disabled={busy || i.triageStatus === "queued"} onClick={() => act(() => teamApi.triage(i.id, hint))}>{i.triageStatus === "none" ? "Do triage" : "Triage ponownie"}</Btn>
                    <Btn kind="primary" disabled={busy} title="Tworzy task od razu, z pominięciem oceny" onClick={() => act(() => teamApi.accept(i.id, hint))}>Zrealizuj</Btn>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {!!data?.foreignPrs.length && (
        <>
          <h3 className="mb-2 mt-4 text-sm font-semibold">PR od obcych autorów</h3>
          {data.foreignPrs.map((p) => (
            <div key={p.number} className="mb-1.5 flex items-center gap-2 rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm">
              <a href={p.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">#{p.number} {p.title} <span className="text-text-faint">({p.author})</span></a>
              <Btn disabled={busy || !enabled} onClick={() => act(() => teamApi.reviewPr(projectId, p.number))}>Zleć review</Btn>
            </div>
          ))}
        </>
      )}
      <div className="mt-4 flex justify-end"><Btn onClick={onClose}>Zamknij</Btn></div>
    </Modal>
  );
}
