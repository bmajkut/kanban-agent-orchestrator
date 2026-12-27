import { useEffect, useState } from "react";
import { navigate } from "../router.ts";
import { Btn, ErrorBox, Field, Modal } from "../components/ui.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Terminal } from "../components/Terminal.tsx";
import { JOB_LABEL, OUTPUTS, OUTPUT_LABEL, TRIGGER_LABEL, teamApi, type Agent, type Job } from "./teamApi.ts";

type Draft = Pick<Agent, "name" | "instruction" | "enabled" | "timeoutMin" | "permissions" | "blocking"> & { model: string; trigger: string; output: string; schedule: string };
const DAYS = ["poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota", "niedziela"];

const toDraft = (a: Agent | null): Draft => ({
  name: a?.name ?? "",
  instruction: a?.instruction ?? "",
  enabled: a?.enabled ?? true,
  timeoutMin: a?.timeoutMin ?? 60,
  model: a?.model ?? "",
  permissions: a?.permissions ?? "read",
  blocking: a?.blocking ?? false,
  trigger: a?.trigger ?? "pr_version",
  output: a?.output ?? "report",
  schedule: a?.schedule ?? "weekly 1 09:00",
});

// Tworzenie i edycja agenta: instrukcja zachowania, ustawienia i historia akcji.
export function AgentModal({ projectId, agent, prAgents, onClose, onSaved }: { projectId: string; agent: Agent | null; prAgents: number; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState<Draft>(toDraft(agent));
  const [saved, setSaved] = useState(JSON.stringify(toDraft(agent)));
  const [tab, setTab] = useState<"edit" | "history">("edit");
  const [rules, setRules] = useState<{ contract: string; defaultInstruction: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<"leave" | "reset" | "delete" | null>(null);
  const [hint, setHint] = useState("");
  const [started, setStarted] = useState(false);
  const custom = !agent || agent.kind === "custom";
  const dirty = JSON.stringify(d) !== saved;
  const set = (v: Partial<Draft>) => setD((x) => ({ ...x, ...v }));

  useEffect(() => {
    if (agent) teamApi.rules(agent.id).then(setRules).catch(() => {});
  }, [agent?.id]);

  const close = () => (dirty ? setAsk("leave") : onClose());
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      if (agent) await teamApi.saveAgent(agent.id, d);
      else await teamApi.createAgent(projectId, d);
      setSaved(JSON.stringify(d));
      onSaved();
      if (!agent) onClose();
    });
  // Zmiana wyzwalacza może unieważnić wynik i blokowanie.
  const setTrigger = (trigger: string) => {
    const output = OUTPUTS[trigger].includes(d.output) ? d.output : "report";
    set({ trigger, output, blocking: trigger === "pr_version" && output === "pr_comment" && d.blocking });
  };
  const setOutput = (output: string) => set({ output, blocking: output === "pr_comment" && d.blocking, permissions: output === "pull_request" ? "full" : d.permissions });

  return (
    <>
      <Modal wide onClose={close} title={agent ? agent.name : "Nowy agent"}>
        {agent && (
          <div className="mb-4 flex gap-1">
            {(["edit", "history"] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className={`rounded-md px-3 py-1.5 text-sm ${tab === t ? "bg-bg-hover text-text" : "text-text-muted hover:text-text"}`}>
                {t === "edit" ? "Zachowanie" : "Historia"}
              </button>
            ))}
          </div>
        )}
        {error && <ErrorBox>{error}</ErrorBox>}
        {tab === "history" && agent ? (
          <History agentId={agent.id} />
        ) : (
          <>
            {agent?.blocked && <div className="mb-3 rounded-lg bg-status-waiting/15 px-3 py-2 text-sm text-status-waiting">Agent nie pracuje: {agent.blocked}</div>}
            <Field label="Nazwa">
              <input value={d.name} onChange={(e) => set({ name: e.target.value })} className="input" placeholder="np. Security" />
            </Field>
            <Field label="Jak ma się zachowywać" hint="Markdown. Zmiana działa od następnej akcji agenta.">
              <textarea
                value={d.instruction}
                onChange={(e) => set({ instruction: e.target.value })}
                rows={16}
                className="input resize-y font-mono"
                placeholder={"Czym się zajmuje, na co ma uważać, czego nie robić…"}
              />
            </Field>
            {rules && (
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <details className="min-w-0 flex-1 text-xs text-text-muted">
                  <summary className="cursor-pointer text-text-faint hover:text-text-muted">Stałe zasady systemu dołączane do tego opisu</summary>
                  <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-bg p-3 font-mono">{rules.contract}</pre>
                </details>
                {rules.defaultInstruction && rules.defaultInstruction !== d.instruction && <Btn onClick={() => setAsk("reset")}>Przywróć domyślny opis</Btn>}
              </div>
            )}

            {custom && (
              <div className="grid gap-x-3 sm:grid-cols-2">
                <Field label="Kiedy działa">
                  <select value={d.trigger} onChange={(e) => setTrigger(e.target.value)} className="input">
                    {Object.keys(OUTPUTS).map((k) => <option key={k} value={k}>{TRIGGER_LABEL[k]}</option>)}
                  </select>
                </Field>
                <Field label="Co robi z wynikiem">
                  <select value={d.output} onChange={(e) => setOutput(e.target.value)} className="input">
                    {OUTPUTS[d.trigger].map((k) => <option key={k} value={k}>{OUTPUT_LABEL[k]}</option>)}
                  </select>
                </Field>
                {d.trigger === "schedule" && <ScheduleField value={d.schedule} onChange={(schedule) => set({ schedule })} />}
                <Field label="Uprawnienia" hint={d.permissions === "full" ? "Agent może uruchamiać dowolne polecenia na tym serwerze." : "Może tylko czytać kod projektu."}>
                  <select value={d.permissions} disabled={d.output === "pull_request"} onChange={(e) => set({ permissions: e.target.value as "read" | "full" })} className="input disabled:opacity-60">
                    <option value="read">tylko odczyt</option>
                    <option value="full">pełne</option>
                  </select>
                </Field>
                {d.trigger === "pr_version" && (
                  <div className="mb-3 text-xs text-text-muted">
                    {d.output === "pr_comment" && (
                      <label className="flex items-center gap-2 pt-5 text-sm text-text">
                        <input type="checkbox" checked={d.blocking} onChange={(e) => set({ blocking: e.target.checked })} className="accent-accent" />
                        Blokuje PR do czasu akceptacji
                      </label>
                    )}
                    <p className="mt-2">Każda nowa wersja PR uruchomi {prAgents + (agent?.trigger === "pr_version" && agent.enabled ? 0 : 1)} agentów (z Reviewerem).</p>
                  </div>
                )}
              </div>
            )}

            <div className="grid gap-x-3 sm:grid-cols-3">
              <Field label="Model" hint="Puste = domyślny model Claude Code">
                <input value={d.model} onChange={(e) => set({ model: e.target.value })} className="input" placeholder="np. sonnet" />
              </Field>
              <Field label="Limit czasu akcji (min)">
                <input type="number" min={1} max={600} value={d.timeoutMin} onChange={(e) => set({ timeoutMin: Number(e.target.value) })} className="input" />
              </Field>
              <label className="mb-3 flex items-center gap-2 text-sm sm:pt-4">
                <input type="checkbox" checked={d.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="accent-accent" />
                Włączony
              </label>
            </div>

            {agent && custom && ["manual", "schedule", "merged"].includes(agent.trigger ?? "") && (
              <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border p-2">
                <input value={hint} onChange={(e) => setHint(e.target.value)} className="input !mt-0 min-w-0 flex-1 basis-52" placeholder="Wskazówka na to uruchomienie (opcjonalnie)" />
                <Btn disabled={busy || dirty} title={dirty ? "Najpierw zapisz zmiany" : undefined} onClick={() => run(async () => { await teamApi.run(agent.id, hint); setHint(""); setStarted(true); onSaved(); })}>
                  Uruchom
                </Btn>
                {started && <span className="text-xs text-status-running">Dodano do kolejki</span>}
              </div>
            )}

            <div className="flex items-center gap-2">
              {agent && custom && <Btn kind="danger" onClick={() => setAsk("delete")}>Usuń agenta</Btn>}
              <Btn className="ml-auto" onClick={close}>Zamknij</Btn>
              <Btn kind="primary" disabled={busy || !dirty} onClick={save}>{agent ? "Zapisz" : "Dodaj agenta"}</Btn>
            </div>
          </>
        )}
      </Modal>
      {ask === "leave" && <ConfirmDialog title="Odrzucić niezapisane zmiany?" confirmLabel="Odrzuć" danger onCancel={() => setAsk(null)} onConfirm={onClose} />}
      {ask === "reset" && (
        <ConfirmDialog title="Przywrócić domyślny opis?" body="Twój opis zostanie zastąpiony w edytorze. Zmiana wejdzie w życie po zapisaniu." confirmLabel="Przywróć" onCancel={() => setAsk(null)} onConfirm={() => { set({ instruction: rules!.defaultInstruction! }); setAsk(null); }} />
      )}
      {ask === "delete" && agent && (
        <ConfirmDialog danger title={`Usunąć agenta „${agent.name}”?`} body="Jego trwające i oczekujące akcje zostaną anulowane." confirmLabel="Usuń" onCancel={() => setAsk(null)} onConfirm={() => run(async () => { await teamApi.deleteAgent(agent.id); onSaved(); onClose(); })} />
      )}
    </>
  );
}

function ScheduleField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [kind, ...rest] = value.split(" ");
  const time = kind === "hourly" ? "09:00" : rest.at(-1)!;
  const day = kind === "weekly" ? rest[0] : "1";
  return (
    <Field label="Harmonogram (czas serwera)">
      <div className="flex gap-2">
        <select value={kind} onChange={(e) => onChange(e.target.value === "hourly" ? "hourly 6" : e.target.value === "daily" ? `daily ${time}` : `weekly ${day} ${time}`)} className="input">
          <option value="hourly">co kilka godzin</option>
          <option value="daily">codziennie</option>
          <option value="weekly">co tydzień</option>
        </select>
        {kind === "hourly" && <input type="number" min={1} max={24} value={rest[0]} onChange={(e) => onChange(`hourly ${e.target.value}`)} className="input" />}
        {kind === "weekly" && (
          <select value={day} onChange={(e) => onChange(`weekly ${e.target.value} ${time}`)} className="input">
            {DAYS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
          </select>
        )}
        {kind !== "hourly" && <input type="time" required value={time} onChange={(e) => e.target.value && onChange(kind === "daily" ? `daily ${e.target.value}` : `weekly ${day} ${e.target.value}`)} className="input" />}
      </div>
    </Field>
  );
}

function History({ agentId }: { agentId: string }) {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const load = () => teamApi.jobs(agentId).then(setJobs).catch(() => {});
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [agentId]);
  if (!jobs) return <p className="text-sm text-text-muted">Ładowanie…</p>;
  if (!jobs.length) return <p className="py-6 text-center text-sm text-text-muted">Agent jeszcze nic nie robił.</p>;
  return (
    <div className="space-y-1.5">
      {jobs.map((j) => (
        <div key={j.id} className="rounded-lg border border-border bg-bg-panel">
          <button onClick={() => setOpen(open === j.id ? null : j.id)} className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-sm">
            <span className={`h-1.5 w-1.5 rounded-full ${j.status === "failed" ? "bg-status-exited" : j.status === "running" || j.status === "publishing" ? "bg-status-running" : "bg-status-idle"}`} />
            <span className="min-w-0 flex-1 truncate">{j.subject ?? "Uruchomienie"}</span>
            <span className="text-xs text-text-muted">{JOB_LABEL[j.status]}</span>
            {j.startedAt && <span className="text-xs text-text-faint">{duration(j.startedAt, j.finishedAt)}</span>}
            <span className="text-xs text-text-faint">{new Date(j.createdAt).toLocaleString("pl")}</span>
          </button>
          {open === j.id && (
            <div className="border-t border-border p-3">
              {j.error && <ErrorBox>{j.error}</ErrorBox>}
              {(j.result?.report || j.result?.summary || j.result?.reason) && <p className="mb-2 max-h-60 overflow-y-auto whitespace-pre-wrap text-sm text-text-muted">{j.result.report || j.result.summary || j.result.reason}</p>}
              <div className="h-72"><Terminal key={j.id} jobId={j.id} /></div>
              {j.taskId && <Btn className="mt-2" onClick={() => navigate(`/tasks/${j.taskId}`)}>Otwórz task</Btn>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
function duration(from: number, to: number | null) {
  const s = Math.round(((to ?? Date.now()) - from) / 1000);
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
}
