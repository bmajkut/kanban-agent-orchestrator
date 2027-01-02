import { useEffect, useState } from "react";
import { navigate } from "../router.ts";
import type { Stage } from "../types.ts";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Btn, ErrorBanner, Field, Help, Modal, SettingRow, Tooltip } from "../ui.tsx";
import { teamApi, type Automation, type ForeignPr, type Issue } from "./teamApi.ts";

type Num = "maxRounds" | "maxOpenPrs" | "maxIssuesPerRun" | "releaseMinPrs" | "releaseMaxAgeH";
type StageKey = "stageTodo" | "stageProgress" | "stageReview" | "stageDone";
const LIMITS: [Num, string, string, string, number][] = [
  ["maxRounds", "Fix attempts per PR", "times", "How many times the Developer may correct the same PR: after review, failed checks or a conflict with the main branch.\n\nAfter that the task stops and waits for your decision, so agents don't go around in circles.", 20],
  ["maxOpenPrs", "Agents working at once", "agents", "How many agents may work in this project at the same moment. Tasks that wait for checks, your merge or a release don't count.\n\nThe limit for all projects together is in the Team view (\"Agents at once\"). The lower of the two applies.", 50],
  ["maxIssuesPerRun", "New issues from one run", "issues", "How many GitHub issues the Tester, or your own agent that reports issues, may create in one run.\n\nThe most serious ones go first, the rest are skipped.", 50],
];
const RELEASE: [Num, string, string, string, number][] = [
  ["releaseMinPrs", "After (PRs)", "merged PRs", "A staging deploy starts once this many merged PRs are waiting for it.\n\n1 = after every merge.", 100],
  ["releaseMaxAgeH", "Or after (hours)", "hours", "When fewer PRs are waiting, the deploy still starts after this time, counted from the oldest merge.", 8760],
];
const STAGES: [StageKey, string, string][] = [
  ["stageTodo", "To do", "Column for issues accepted by Triage that wait for the Developer."],
  ["stageProgress", "In progress", "Column for tasks the Developer is working on, fixes after review, and releases being prepared."],
  ["stageReview", "In review", "Column for PRs in review or waiting to be merged, and for changes being tested on staging."],
  ["stageDone", "Done", "Column for finished tasks."],
];
const EDITABLE = [...LIMITS, ...RELEASE, ...STAGES].map((x) => x[0]).concat(["stagingDeployCommand", "stagingUrl", "healthcheckUrl", "trustedAuthors", "label", "labelIssues", "labelPrs", "autoMerge", "mergeHold"] as any) as (keyof Automation)[];

const Section = ({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) => (
  <section className="mt-4">
    <h3 className="mb-1 flex items-baseline gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
      {title}
      {note && <span className="font-normal normal-case tracking-normal text-text-faint">{note}</span>}
    </h3>
    {children}
  </section>
);

export function AutomationModal({ projectId, stages, onClose, onChanged }: { projectId: string; stages: Stage[]; onClose: () => void; onChanged: () => void }) {
  const [server, setServer] = useState<Automation | null>(null);
  const [edits, setEdits] = useState<Partial<Automation>>({});
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    teamApi.automation(projectId).then(setServer).catch((e) => setError(e.message));
  }, [projectId]);
  // What is already open on GitHub — asked only while automation is off.
  const [existing, setExisting] = useState<{ issues: number; prs: number } | null>(null);
  const [take, setTake] = useState({ existingIssues: false, existingPrs: false });
  const off = server?.enabled === false;
  useEffect(() => {
    if (off) teamApi.existing(projectId).then(setExisting).catch((e) => setError(e.message));
  }, [projectId, off, server?.label, server?.labelIssues, server?.labelPrs]);
  const a = server && { ...server, ...edits };
  const dirty = !!server && EDITABLE.some((k) => k in edits && edits[k] !== server[k]);
  // The counts of open issues and PRs depend on the saved label.
  const labelDirty = !!a && !!server && (["label", "labelIssues", "labelPrs"] as const).some((k) => a[k] !== server[k]);
  const set = (v: Partial<Automation>) => {
    setNote(null);
    setEdits((x) => ({ ...x, ...v }));
  };
  const save = async () => {
    const v: any = {};
    for (const k of EDITABLE) if (a![k] !== null) v[k] = a![k];
    await teamApi.saveAutomation(projectId, v);
    setEdits({});
  };
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await fn();
      setServer(await teamApi.automation(projectId));
      setNote(msg);
      onChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const close = () => (dirty ? setLeaving(true) : onClose());
  const number = ([k, label, , tip, max]: (typeof LIMITS)[number]) => (
    <Field key={k} label={label} tip={tip} className="mb-2">
      <input type="number" min={1} max={max} value={a![k] || ""} onChange={(e) => set({ [k]: Number(e.target.value) })} className="input !py-1.5" />
    </Field>
  );
  const text = (k: "stagingDeployCommand" | "trustedAuthors", label: string, tip: string, placeholder: string) => (
    <SettingRow label={label} tip={tip}>
      <input value={a![k]} onChange={(e) => set({ [k]: e.target.value })} placeholder={placeholder} className="input !mt-0 !py-1 font-mono text-xs sm:!w-[26rem]" />
    </SettingRow>
  );
  const staging = !!server?.stagingDeployCommand && !!server.stagingUrl;
  return (
    <>
      <Modal
        size="lg"
        title="Automation"
        onClose={close}
        footer={
          <>
            <span role="status" className={`min-w-0 flex-1 truncate text-xs ${dirty ? "text-status-waiting" : "text-status-running"}`}>{dirty ? "Unsaved changes" : note}</span>
            <Btn kind={off ? "ghost" : "primary"} disabled={busy || !dirty} onClick={() => act(save, "Saved")}>Save</Btn>
          </>
        }
      >
        {error && <ErrorBanner>{error}</ErrorBanner>}
        {!a ? (
          !error && <p className="text-sm text-text-muted">Loading…</p>
        ) : (
          <>
            <div className="rounded-lg border border-border bg-bg-panel px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`h-2 w-2 flex-shrink-0 rounded-full ${a.enabled ? "bg-status-running" : "bg-status-idle"}`} />
                <div className="min-w-40 flex-1 text-sm">
                  {a.enabled ? <>On for <b>{a.repo}</b></> : "Off — agents are not working"}
                  {a.lastSyncAt && <div className="text-xs text-text-faint">GitHub checked: {new Date(a.lastSyncAt).toLocaleString()}</div>}
                </div>
                {a.enabled ? (
                  <>
                    <Tooltip text="Checks GitHub right away. It also happens by itself every 2 minutes.">
                      <Btn disabled={busy} onClick={() => act(() => teamApi.sync(projectId), "GitHub checked")}>Check now</Btn>
                    </Tooltip>
                    <Tooltip text={staging ? "Deploys all merged changes to staging now, without waiting for the thresholds below. Never touches production." : "Fill in the staging deploy command and address below first."}>
                      <Btn disabled={busy || !staging} onClick={() => act(() => teamApi.release(projectId), "Release created")}>Deploy to staging</Btn>
                    </Tooltip>
                    <Tooltip text="Interrupts the agents of this project and stops reading GitHub. Work in progress is resumed after you turn it on again.">
                      <Btn kind="danger" disabled={busy} onClick={() => act(() => teamApi.disable(projectId), "Turned off")}>Turn off</Btn>
                    </Tooltip>
                  </>
                ) : (
                  <Tooltip text={labelDirty ? "Save the changed label first." : "Saves the settings and starts the team: from now on agents react to the issues, comments and PRs described below."}>
                    <Btn kind="primary" disabled={busy || !existing || labelDirty} onClick={() => act(async () => { await save(); await teamApi.enable(projectId, take); }, "Turned on")}>Turn on</Btn>
                  </Tooltip>
                )}
              </div>
              {a.lastError && <p className="mt-1.5 text-xs text-status-exited">{a.lastError}</p>}
              {off && !labelDirty && existing && existing.issues + existing.prs > 0 && (
                <div className="mt-2 border-t border-border pt-2 text-sm">
                  <p className="mb-1 flex items-center gap-1.5 text-xs text-text-muted">
                    Already open on GitHub — include them?
                    <Help text={'Unchecked ones are left alone. You can send them to the agents later, one by one, from "Issues".\n\nWhat you add later is picked up automatically, following the rules below.'} />
                  </p>
                  <div className="flex flex-wrap gap-x-5">
                    {existing.issues > 0 && (
                      <label className="flex items-center gap-2 py-0.5">
                        <input type="checkbox" checked={take.existingIssues} onChange={(e) => setTake({ ...take, existingIssues: e.target.checked })} className="accent-accent" />
                        Assess open issues ({existing.issues})
                      </label>
                    )}
                    {existing.prs > 0 && (
                      <label className="flex items-center gap-2 py-0.5">
                        <input type="checkbox" checked={take.existingPrs} onChange={(e) => setTake({ ...take, existingPrs: e.target.checked })} className="accent-accent" />
                        Review open PRs ({existing.prs})
                      </label>
                    )}
                  </div>
                </div>
              )}
            </div>

            <Section title="What the team takes on">
              <div className="grid grid-cols-1 gap-x-3 pt-1 sm:grid-cols-3">
                <Field label="Team label" className="mb-2" tip={"Add this label to an issue or PR on GitHub and the team takes it on. KAO creates the label in the repository.\n\nThe Reviewer, Triage and your own agents can have a different one, set on the agent's card."}>
                  <input value={a.label} maxLength={50} onChange={(e) => set({ label: e.target.value })} className="input !py-1.5" placeholder="kao" />
                </Field>
                {([["labelIssues", "Issues", "Which GitHub issues Triage assesses.\n\nIssues reported by the team's own agents never need the label."], ["labelPrs", "Pull requests", "Which of your PRs are reviewed.\n\nPRs opened by the team are always reviewed, with or without the label. Drafts of yours are left alone."]] as const).map(([k, label, tip]) => (
                  <Field key={k} label={label} tip={tip} className="mb-2">
                    <select value={a[k] ? "label" : "all"} onChange={(e) => set({ [k]: e.target.value === "label" })} className="input !py-1.5">
                      <option value="label">only with the label</option>
                      <option value="all">all</option>
                    </select>
                  </Field>
                ))}
              </div>
              {text("trustedAuthors", "Trusted GitHub users", `Agents only react to issues, comments and PRs of these people. Separate logins with commas.\n\nYour account${a.login ? ` (${a.login})` : ""} is always trusted. Agents can run anything on this server, so add only people you would give access to it.`, "login1, login2")}
            </Section>

            <Section title="Limits">
              <div className="grid grid-cols-1 gap-x-3 pt-1 sm:grid-cols-3">
                {LIMITS.map(number)}
              </div>
            </Section>

            <Section title="Merging" note={a.autoMerge ? undefined : "nothing is merged without you"}>
              <div className="grid grid-cols-1 gap-x-3 pt-1 sm:grid-cols-3">
                <Field label="Who merges the team's PRs" className="mb-2" tip={"me – the PR waits for you on GitHub\nthe team – KAO merges it into the main branch once every check passed and the Reviewer (and agents that must approve) accepted exactly this version. This also covers PRs already waiting.\n\nYour own PRs are never merged, and production is never deployed. To hold one PR, turn it back into a draft on GitHub."}>
                  <select value={a.autoMerge} onChange={(e) => set({ autoMerge: e.target.value as Automation["autoMerge"] })} className="input !py-1.5">
                    <option value="">me</option>
                    <option value="squash">the team – squash</option>
                    <option value="merge">the team – merge commit</option>
                    <option value="rebase">the team – rebase</option>
                  </select>
                </Field>
                <Field label="Leave these changes to me" className="mb-2 sm:col-span-2" tip={"A PR that touches any of these files always waits for your merge. Separate with commas.\n\ndeployment/ – a folder with this name anywhere\nDockerfile* – file names; * matches anything\nsrc/pay/*.ts – a path"}>
                  <input value={a.mergeHold} disabled={!a.autoMerge} onChange={(e) => set({ mergeHold: e.target.value })} className="input !py-1.5 font-mono text-xs disabled:opacity-60" />
                </Field>
              </div>
            </Section>

            <Section title="Staging" note={staging ? undefined : "optional — without it Release and Tester don't work, and issues are closed right after the merge"}>
              {text("stagingDeployCommand", "Deploy command", "The command that puts a version on your test server. It runs in a folder with the code of that version.\n\nYou can use $KAO_VERSION (e.g. v1.2.0) and $KAO_SHA (the commit).", "./deploy-staging.sh")}
              <div className="grid grid-cols-2 gap-x-3 pt-1 sm:grid-cols-[2fr_2fr_1fr_1fr]">
                {([["stagingUrl", "Address", "Where the test version opens in a browser. The Tester checks the changes there.", "https://staging.example.com"], ["healthcheckUrl", "Health check", "Optional. An address that responds correctly when the app is up. After a deploy KAO waits for it before starting the Tester.", "https://staging.example.com/health"]] as const).map(([k, label, tip, placeholder]) => (
                  <Field key={k} label={label} tip={tip} className="mb-2">
                    <input value={a[k]} onChange={(e) => set({ [k]: e.target.value })} placeholder={placeholder} title={a[k]} className="input !py-1.5 font-mono text-xs" />
                  </Field>
                ))}
                {RELEASE.map(number)}
              </div>
            </Section>

            <Section title="Board columns" note="where the team puts its tasks">
              <div className="grid grid-cols-2 gap-x-3 pt-1 sm:grid-cols-4">
                {STAGES.map(([k, label, tip]) => (
                  <Field key={k} label={label} tip={tip} className="mb-2">
                    <select value={a[k] ?? ""} onChange={(e) => set({ [k]: e.target.value })} className="input !py-1.5">
                      <option value="" disabled>choose</option>
                      {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </Field>
                ))}
              </div>
            </Section>
          </>
        )}
      </Modal>
      {leaving && <ConfirmDialog danger title="Discard unsaved changes?" body="The settings you changed will not be saved." confirmLabel="Discard" onCancel={() => setLeaving(false)} onConfirm={onClose} />}
    </>
  );
}

const TRIAGE: Record<string, [string, string, string]> = {
  none: ["not assessed", "text-text-faint", "The team left it alone: it has no label, was created before automation was turned on, or comes from someone outside the trusted users. You can hand it over here."],
  queued: ["being assessed", "text-accent", "Triage is reading this issue or will start soon."],
  accepted: ["accepted", "text-status-running", "Triage accepted it and created a task on the board."],
  declined: ["put aside", "text-status-waiting", "Not planned for now. The reason is in a comment on GitHub. Your new comment there starts another assessment."],
  closed: ["closed", "text-text-faint", "Closed on GitHub."],
  error: ["assessment failed", "text-status-exited", "Something went wrong. Open the issue to see the reason and try again."],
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
  const fresh = data?.issues.filter((i) => i.state === "open" && i.trusted && i.picked && i.triageStatus === "none").length ?? 0;
  return (
    <Modal size="lg" title="GitHub issues" onClose={onClose}>
      {error && <ErrorBanner>{error}</ErrorBanner>}
      {!enabled && <p className="mb-3 text-sm text-status-waiting">Automation is off — the list is not refreshed.</p>}
      {fresh > 0 && enabled && (
        <div className="mb-3 flex items-center gap-3 rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm">
          <span className="flex-1">Issues not assessed yet: {fresh}</span>
          <Tooltip text="Triage reads each of them, then creates a task or explains in a comment why not."><Btn disabled={busy} onClick={() => act(() => teamApi.triageAll(projectId))}>Assess all</Btn></Tooltip>
        </div>
      )}
      {!data && !error && <p className="text-sm text-text-muted">Loading…</p>}
      {data && !data.issues.length && <p className="py-6 text-center text-sm text-text-muted">No issues.</p>}
      <div className="space-y-1.5">
        {data?.issues.map((i) => (
          <div key={i.id} className="rounded-lg border border-border bg-bg-panel">
            <button onClick={() => { setOpen(open === i.id ? null : i.id); setHint(""); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm">
              <span className="text-text-faint">#{i.number}</span>
              <span className="min-w-0 flex-1 truncate">{i.title}</span>
              {!i.trusted && <span className="rounded bg-status-exited/15 px-1.5 text-xs text-status-exited">untrusted author</span>}
              {i.trusted && !i.picked && i.state === "open" && !i.taskActive && <Tooltip text="The team ignores this issue until it gets the label. Assess and Implement add it for you."><span className="rounded bg-bg-hover px-1.5 text-xs text-text-muted">no label</span></Tooltip>}
              <Tooltip text={TRIAGE[i.triageStatus]?.[2] ?? i.triageStatus}><span className={`text-xs ${TRIAGE[i.triageStatus]?.[1]}`}>{TRIAGE[i.triageStatus]?.[0] ?? i.triageStatus}</span></Tooltip>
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
                    <Tooltip text="Triage decides whether to do it, taking your guidance into account."><Btn disabled={busy || i.triageStatus === "queued"} onClick={() => act(() => teamApi.triage(i.id, hint))}>{i.triageStatus === "none" ? "Assess" : "Assess again"}</Btn></Tooltip>
                    <Tooltip text="Skips the assessment: creates a task right away and hands it to the Developer."><Btn kind="primary" disabled={busy} onClick={() => act(() => teamApi.accept(i.id, hint))}>Implement</Btn></Tooltip>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {!!data?.foreignPrs.length && (
        <>
          <h3 className="mb-1.5 mt-4 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-muted">PRs left out of review <Help text={"PRs the team doesn't touch until you ask:\nno label – add it on GitHub or click Request review\nskipped – left out when turning automation on, or removed from the board\nuntrusted author – someone outside the trusted users"} /></h3>
          {data.foreignPrs.map((p) => (
            <div key={p.number} className="mb-1.5 flex items-center gap-2 rounded-lg border border-border bg-bg-panel px-3 py-2 text-sm">
              <a href={p.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">#{p.number} {p.title} <span className="text-text-faint">({p.author})</span></a>
              {p.reason && <span className="text-xs text-text-faint">{{ author: "untrusted author", label: "no label", skipped: "skipped" }[p.reason]}</span>}
              <Tooltip text="Sends this PR to review and adds the label on GitHub if it is needed."><Btn disabled={busy || !enabled} onClick={() => act(() => teamApi.reviewPr(projectId, p.number))}>Request review</Btn></Tooltip>
            </div>
          ))}
        </>
      )}
    </Modal>
  );
}
