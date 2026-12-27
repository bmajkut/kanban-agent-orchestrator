import { useEffect, useState } from "react";
import { navigate } from "../router.ts";
import { Btn, Field, ErrorBanner, Help, Modal, Tabs } from "../ui.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Activity, duration } from "./Activity.tsx";
import { JOB_LABEL, OUTPUTS, OUTPUT_LABEL, TRIGGER_LABEL, teamApi, type Agent, type Automation, type Job } from "./teamApi.ts";

type Draft = Pick<Agent, "name" | "instruction" | "enabled" | "timeoutMin" | "permissions" | "blocking"> & { model: string; trigger: string; output: string; schedule: string; label: string };
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const PR_LABEL = "Empty = the same PRs as the rest of the team.\n\nWith its own label the agent reviews only PRs that have this label, on the PR itself or on the issue it came from. This way several reviewers can split the work.";
const LABEL_TIP: Record<string, string> = {
  triage: "Empty = the team's setting.\n\nWith its own label Triage assesses only issues that have this label instead of the team's one.",
  reviewer: "Empty = the team's setting.\n\nWith its own label the Reviewer takes only those of your PRs that have this label instead of the team's one. PRs opened by the team are always reviewed.",
  pr_version: PR_LABEL,
  merged: "Empty = runs after every merge of a PR the team was working on.\n\nWith its own label it runs only when the PR, or the issue it came from, has this label.",
};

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
  label: a?.label ?? "",
  schedule: a?.schedule ?? "weekly 1 09:00",
});

// Create and edit an agent: behaviour, settings and action history.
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
  const [team, setTeam] = useState<Automation | null>(null);
  const custom = !agent || agent.kind === "custom";
  const dirty = JSON.stringify(d) !== saved;
  const set = (v: Partial<Draft>) => setD((x) => ({ ...x, ...v }));

  useEffect(() => {
    if (agent) teamApi.rules(agent.id).then(setRules).catch(() => {});
  }, [agent?.id]);

  useEffect(() => {
    teamApi.automation(projectId).then(setTeam).catch(() => {});
  }, [projectId]);
  // Only agents that pick issues or PRs have a label.
  const picks = custom ? d.trigger : agent!.role;
  const teamLabel = !team ? "" : picks === "merged" ? "every change of the team" : (picks === "triage" ? team.labelIssues : team.labelPrs) ? `${team.label} (team label)` : picks === "triage" ? "all issues" : "all PRs";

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
  // Changing the trigger may invalidate the output and blocking.
  const setTrigger = (trigger: string) => {
    const output = OUTPUTS[trigger].includes(d.output) ? d.output : "report";
    set({ trigger, output, blocking: trigger === "pr_version" && output === "pr_comment" && d.blocking });
  };
  const setOutput = (output: string) => set({ output, blocking: output === "pr_comment" && d.blocking, permissions: output === "pull_request" ? "full" : d.permissions });

  return (
    <>
      <Modal
        size="xl"
        onClose={close}
        title={agent ? agent.name : "New agent"}
        tabs={agent && <Tabs value={tab} onChange={setTab} items={[["edit", "Behaviour"], ["history", "History"]]} />}
        footer={
          tab === "edit" && (
            <>
              {agent && custom && <Btn kind="danger" onClick={() => setAsk("delete")}>Delete agent</Btn>}
              <span role="status" className="ml-auto text-xs text-status-waiting">{agent && dirty ? "Unsaved changes" : ""}</span>
              <Btn kind="primary" disabled={busy || !dirty || !d.name.trim()} onClick={save}>{agent ? "Save" : "Add agent"}</Btn>
            </>
          )
        }
      >
        {error && <ErrorBanner>{error}</ErrorBanner>}
        {tab === "history" && agent ? (
          <History agentId={agent.id} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
            <div className="flex min-h-80 min-w-0 flex-1 flex-col">
              <div className="flex items-center gap-1.5 text-xs font-medium text-text-muted">
                <label htmlFor="agent-instruction">How it should behave</label>
                <Help text={"Describe in your own words what the agent does, what to watch out for and what not to do. Any language, Markdown allowed.\n\nChanges apply from its next action."} />
                {rules?.defaultInstruction && rules.defaultInstruction !== d.instruction && (
                  <button type="button" onClick={() => setAsk("reset")} className="ml-auto font-normal text-accent hover:underline">Restore default</button>
                )}
              </div>
              <textarea id="agent-instruction" value={d.instruction} onChange={(e) => set({ instruction: e.target.value })} className="input min-h-40 flex-1 resize-none font-mono text-[13px] leading-relaxed" placeholder={"What it does, what to watch out for, what not to do…"} />
              {rules && (
                <details className="mt-2 text-xs text-text-muted">
                  <summary className="cursor-pointer text-text-faint hover:text-text-muted">Fixed rules KAO adds to this description</summary>
                  <pre className="mt-1.5 max-h-52 overflow-y-auto whitespace-pre-wrap rounded-lg bg-bg p-3 font-mono">{rules.contract}</pre>
                </details>
              )}
            </div>

            <div className="flex-shrink-0 md:w-72 md:overflow-y-auto md:border-l md:border-border md:pl-4">
              {agent?.blocked && <div className="mb-3 rounded-lg bg-status-waiting/15 px-3 py-2 text-xs text-status-waiting">Not working: {agent.blocked}</div>}
              <label className="mb-3 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={d.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="accent-accent" />
                Enabled
                <Help text="A disabled agent takes no new work. Its queued actions wait until you enable it." />
              </label>
              <Field label="Name">
                <input value={d.name} onChange={(e) => set({ name: e.target.value })} className="input !py-1.5" placeholder="e.g. Security" />
              </Field>
              {custom && (
                <>
                  <Field label="When it runs" tip={"new PR version – after every push to a PR\nafter merge – when you merge a PR\nafter staging deploy – when the Tester finishes\non a schedule – e.g. every Monday\nmanual only – when you click Run"}>
                    <select value={d.trigger} onChange={(e) => setTrigger(e.target.value)} className="input !py-1.5">
                      {Object.keys(OUTPUTS).map((k) => <option key={k} value={k}>{TRIGGER_LABEL[k]}</option>)}
                    </select>
                  </Field>
                  {d.trigger === "schedule" && <ScheduleField value={d.schedule} onChange={(schedule) => set({ schedule })} />}
                  <Field label="What it does with the result" tip={"report – only in KAO, in this agent's History\nPR comment – a comment on GitHub\nnew issues – creates issues, which then go through Triage\nPR with changes – changes the code and opens a PR\n\nThe choice depends on when the agent runs."}>
                    <select value={d.output} onChange={(e) => setOutput(e.target.value)} className="input !py-1.5">
                      {OUTPUTS[d.trigger].map((k) => <option key={k} value={k}>{OUTPUT_LABEL[k]}</option>)}
                    </select>
                  </Field>
                  {d.trigger === "pr_version" && d.output === "pr_comment" && (
                    <label className="mb-3 flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={d.blocking} onChange={(e) => set({ blocking: e.target.checked })} className="accent-accent" />
                      Must approve the PR
                      <Help text="On: the PR is not marked ready for your merge until this agent has no blocking findings, just like the Reviewer.\n\nOff: its comments are only informative." />
                    </label>
                  )}
                  <Field label="Permissions" tip={"read only – can only read the project's code\nfull – can run any command on this server and change files\n\nAn agent that opens PRs always needs full."}>
                    <select value={d.permissions} disabled={d.output === "pull_request"} onChange={(e) => set({ permissions: e.target.value as "read" | "full" })} className="input !py-1.5 disabled:opacity-60">
                      <option value="read">read only</option>
                      <option value="full">full</option>
                    </select>
                  </Field>
                </>
              )}
              {LABEL_TIP[picks] && (
                <Field label="Own label" tip={LABEL_TIP[picks]}>
                  <input value={d.label} maxLength={50} onChange={(e) => set({ label: e.target.value })} className="input !py-1.5" placeholder={teamLabel} />
                </Field>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field label="Model" tip={"Which Claude model the agent uses, e.g. sonnet, opus or haiku.\n\nEmpty = the default model of Claude Code on this server."}>
                  <input value={d.model} onChange={(e) => set({ model: e.target.value })} className="input !py-1.5" placeholder="default" />
                </Field>
                <Field label="Time limit (min)" tip={"How long one action may take. After that it is interrupted and tried again, up to 3 times in total."}>
                  <input type="number" min={1} max={600} value={d.timeoutMin || ""} onChange={(e) => set({ timeoutMin: Number(e.target.value) })} className="input !py-1.5" />
                </Field>
              </div>
              {custom && d.trigger === "pr_version" && (
                <p className="mb-3 text-xs text-text-faint">Each new PR version starts up to {prAgents + (agent?.trigger === "pr_version" && agent.enabled ? 0 : 1)} agents, Reviewer included. All of them use your Claude limit.</p>
              )}
              {agent && custom && ["manual", "schedule", "merged"].includes(agent.trigger ?? "") && (
                <div className="mb-1 rounded-lg border border-border p-2.5">
                  <Field label="Run now" tip="Starts one extra run right away. You can add guidance just for this run." className="mb-2">
                    <input value={hint} onChange={(e) => setHint(e.target.value)} className="input !py-1.5" placeholder="Guidance (optional)" />
                  </Field>
                  <div className="flex items-center gap-2">
                    <Btn disabled={busy || dirty} onClick={() => run(async () => { await teamApi.run(agent.id, hint); setHint(""); setStarted(true); onSaved(); })}>Run</Btn>
                    <span className={`text-xs ${started && !dirty ? "text-status-running" : "text-text-faint"}`}>{dirty ? "Save your changes first" : started ? "Added to the queue" : ""}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
      {ask === "leave" && <ConfirmDialog title="Discard unsaved changes?" body="What you changed in this agent will not be saved." confirmLabel="Discard" danger onCancel={() => setAsk(null)} onConfirm={onClose} />}
      {ask === "reset" && (
        <ConfirmDialog title="Restore the default description?" body="Your description will be replaced in the editor. The change takes effect after you save." confirmLabel="Restore" onCancel={() => setAsk(null)} onConfirm={() => { set({ instruction: rules!.defaultInstruction! }); setAsk(null); }} />
      )}
      {ask === "delete" && agent && (
        <ConfirmDialog danger title={`Delete agent "${agent.name}"?`} body="Its running and queued actions will be cancelled." confirmLabel="Delete" onCancel={() => setAsk(null)} onConfirm={() => run(async () => { await teamApi.deleteAgent(agent.id); onSaved(); onClose(); })} />
      )}
    </>
  );
}

function ScheduleField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [kind, ...rest] = value.split(" ");
  const time = kind === "hourly" ? "09:00" : rest.at(-1)!;
  const day = kind === "weekly" ? rest[0] : "1";
  return (
    <Field label="Schedule" tip="Server time. A run missed while KAO was off is made up once after it starts.">
      <div className="flex flex-wrap gap-x-2 [&>*]:!w-auto [&>*]:flex-1 [&>*]:!py-1.5">
        <select value={kind} onChange={(e) => onChange(e.target.value === "hourly" ? "hourly 6" : e.target.value === "daily" ? `daily ${time}` : `weekly ${day} ${time}`)} className="input">
          <option value="hourly">every few hours</option>
          <option value="daily">daily</option>
          <option value="weekly">weekly</option>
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
  if (!jobs) return <p className="text-sm text-text-muted">Loading…</p>;
  if (!jobs.length) return <p className="py-6 text-center text-sm text-text-muted">The agent hasn't done anything yet.</p>;
  const job = jobs.find((j) => j.id === open);
  if (job)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="mb-2 flex items-center gap-2">
          <Btn onClick={() => setOpen(null)}>← All actions</Btn>
          <span className="min-w-0 flex-1 truncate text-sm">{job.subject ?? "Run"}</span>
          {job.taskId && <Btn onClick={() => navigate(`/tasks/${job.taskId}`)}>Open task</Btn>}
        </div>
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-border">
          <Activity key={job.id} jobId={job.id} />
        </div>
      </div>
    );
  return (
    <div className="space-y-1">
      {jobs.map((j) => (
        <button key={j.id} onClick={() => setOpen(j.id)} className="flex w-full items-center gap-2 rounded-lg border border-border bg-bg-panel px-3 py-2 text-left text-sm transition-colors hover:border-border-strong hover:bg-bg-hover">
          <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${j.status === "failed" ? "bg-status-exited" : j.status === "running" || j.status === "publishing" ? "bg-status-running" : "bg-status-idle"}`} />
          <span className="min-w-0 flex-1 truncate">{j.subject ?? "Run"}</span>
          <span className="flex-shrink-0 text-xs text-text-muted">{JOB_LABEL[j.status]}</span>
          {j.startedAt && <span className="hidden flex-shrink-0 text-xs text-text-faint sm:inline">{duration(j.startedAt, j.finishedAt)}</span>}
          <span className="flex-shrink-0 text-xs text-text-faint">{new Date(j.createdAt).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
        </button>
      ))}
    </div>
  );
}
