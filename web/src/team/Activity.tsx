import { useEffect, useRef, useState } from "react";
import { Btn, ErrorBanner, Tooltip } from "../ui.tsx";
import { Terminal } from "../components/Terminal.tsx";
import { JOB_LABEL, teamApi, type JobActivity, type Step } from "./teamApi.ts";

const KIND_LABEL: Record<string, string> = { triage: "assesses the issue", develop: "implements the task", rework: "applies review feedback", review: "reviews the PR", release: "prepares the release", test: "tests on staging", custom: "does its job", ask: "answers your question" };
const isLive = (j: { status: string }) => j.status === "running" || j.status === "publishing";

// Readable course of an agent's work: its own words as headings, tool calls folded underneath.
// `ask` adds a field for questions about this work, also long after it is finished.
export function Activity({ workspaceId, jobId, ask }: { workspaceId?: string; jobId?: string; ask?: boolean }) {
  const [asked, setAsked] = useState(0);
  const [jobs, setJobs] = useState<JobActivity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, setNow] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      let live = true;
      try {
        const list = await (jobId ? teamApi.jobActivity(jobId) : teamApi.workspaceActivity(workspaceId!));
        if (stopped) return;
        live = list.some((j) => isLive(j) || (j.kind === "ask" && j.status === "queued"));
        setJobs(list);
        setError(null);
      } catch (e: any) {
        if (!stopped) setError(e.message);
      }
      if (!stopped) timer = setTimeout(load, live ? 2000 : 6000);
    };
    void load();
    const clock = setInterval(() => setNow((n) => n + 1), 1000);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(clock);
    };
  }, [workspaceId, jobId, asked]);

  // Stay at the newest step unless the user scrolled up.
  const count = jobs?.reduce((n, j) => n + 1 + j.steps.length + (j.result ? 1 : 0), 0) ?? 0;
  useEffect(() => {
    if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [count]);

  // Actions from before steps were recorded only have the raw log.
  const rawLog = !!jobs?.length && jobs.every((j) => !j.steps.length && j.startedAt);
  const course = rawLog ? <Terminal workspaceId={workspaceId} jobId={jobId} /> : (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
      className="h-full overflow-y-auto bg-bg px-4 py-4 text-sm sm:px-6"
    >
      <div className="mx-auto max-w-4xl space-y-6">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        {!jobs && !error && <p className="text-text-muted">Loading…</p>}
        {jobs?.length === 0 && <p className="py-10 text-center text-text-muted">The agent hasn't done anything here yet.</p>}
        {jobs?.map((j) => <JobView key={j.id} j={j} />)}
      </div>
    </div>
  );
  if (!ask || !workspaceId || !jobs?.length) return course;
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">{course}</div>
      <AskBar workspaceId={workspaceId} agentName={jobs[0].agentName} canChange={jobs.some((j) => j.kind === "develop")} onAsked={() => { follow.current = true; setAsked((n) => n + 1); }} />
    </div>
  );
}

function AskBar({ workspaceId, agentName, canChange, onAsked }: { workspaceId: string; agentName: string; canChange: boolean; onAsked: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const send = async (change = false) => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      await (change ? teamApi.change(workspaceId, text) : teamApi.ask(workspaceId, text));
      setSent(change);
      setText("");
      onAsked();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex-shrink-0 border-t border-border bg-bg-elevated px-4 py-2.5 sm:px-6">
      <div className="mx-auto max-w-4xl">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        {sent && <p role="status" className="mb-2 text-xs text-status-running">Sent. {agentName} will change the PR, and it will be reviewed again.</p>}
        <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="flex items-end gap-2">
          <textarea
            aria-label={`Ask ${agentName} about this work`}
            value={text}
            rows={Math.min(5, text.split("\n").length)}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={canChange ? `Ask ${agentName} or request a change…` : `Ask ${agentName} about this work…`}
            className="input !mt-0 min-w-0 flex-1 resize-none !py-1.5"
          />
          <Tooltip text="The agent remembers this work and answers here. It only reads: the code, the PR and the task stay as they are."><Btn kind="primary" type="submit" disabled={busy || !text.trim()}>Ask</Btn></Tooltip>
          {canChange && <Tooltip text="Sends this to the agent as work to do: it changes the code in its PR, for example resolves conflicts."><Btn disabled={busy || !text.trim()} onClick={() => void send(true)}>Request change</Btn></Tooltip>}
        </form>
      </div>
    </div>
  );
}

function JobView({ j }: { j: JobActivity }) {
  const live = isLive(j);
  // An answer usually comes twice: as the agent's last words and as the result. Show the fuller one, once.
  const words = j.question && j.result ? j.steps.filter((s) => s.kind === "text").at(-1) : undefined;
  const answer = [words?.title ?? "", String(j.result?.answer ?? "")].sort((a, b) => b.length - a.length)[0];
  const groups = group(j.steps.filter((s) => s !== words));
  return (
    <section aria-label={`${j.agentName}: ${KIND_LABEL[j.kind] ?? j.kind}`}>
      <header className="flex flex-wrap items-center gap-2 border-b border-border pb-2">
        <span className={`h-2 w-2 rounded-full ${live ? "animate-pulse bg-status-running" : j.status === "failed" ? "bg-status-exited" : "bg-status-idle"}`} />
        <h3 className="font-semibold">{j.agentName}</h3>
        <span className="text-text-muted">{KIND_LABEL[j.kind] ?? j.kind}</span>
        <span className="ml-auto text-xs text-text-muted">
          {JOB_LABEL[j.status]}
          {j.startedAt && ` · ${duration(j.startedAt, j.finishedAt)}`}
        </span>
      </header>
      {j.question && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-accent/15 px-3 py-2 leading-relaxed">{j.question}</p>}
      {j.plan && (
        <details className="mt-3 rounded-lg border border-border bg-bg-elevated px-3 py-2">
          <summary className="cursor-pointer text-text-muted hover:text-text">Plan from Triage</summary>
          <p className="mt-2 whitespace-pre-wrap leading-relaxed"><Rich>{j.plan}</Rich></p>
        </details>
      )}
      <div className="mt-3 space-y-3">
        {groups.map((g, i) => <GroupView key={g.key} g={g} live={live && i === groups.length - 1} />)}
        {live && !groups.length && <p className="text-text-muted">Starting…</p>}
        {j.kind === "ask" && j.status === "queued" && !j.error && <p className="text-text-muted">Waiting to start. If the agent is busy here, it answers when it is done.</p>}
        {j.status === "publishing" && j.kind !== "ask" && <p className="text-text-muted">Publishing the result on GitHub…</p>}
      </div>
      {j.error && !live && <div className="mt-3"><ErrorBanner>{j.error}</ErrorBanner></div>}
      {j.result && (j.question ? <p className="mt-3 whitespace-pre-wrap leading-relaxed"><Rich>{answer}</Rich></p> : <Result r={j.result} />)}
    </section>
  );
}

type Group = { key: number; head: Step | null; tools: Step[] };
function group(steps: Step[]): Group[] {
  const out: Group[] = [];
  for (const s of steps) {
    if (s.kind !== "tool") out.push({ key: s.id, head: s, tools: [] });
    else if (out.length && out.at(-1)!.head?.kind !== "error") out.at(-1)!.tools.push(s);
    else out.push({ key: s.id, head: null, tools: [s] });
  }
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
function summary(tools: Step[]): string {
  const n = (...names: string[]) => tools.filter((t) => names.includes(t.tool ?? "")).length;
  const read = n("Read");
  const search = n("Grep", "Glob", "WebSearch");
  const edit = n("Edit", "MultiEdit", "Write", "NotebookEdit");
  const run = n("Bash");
  const other = tools.length - read - search - edit - run;
  return [read && `read ${plural(read, "file")}`, search && plural(search, "search", "searches"), edit && plural(edit, "edit"), run && plural(run, "command"), other && plural(other, "other step")].filter(Boolean).join(" · ");
}

function GroupView({ g, live }: { g: Group; live: boolean }) {
  const [open, setOpen] = useState(false);
  const last = g.tools.at(-1);
  const failed = g.tools.filter((t) => t.failed).length;
  if (g.head?.kind === "attempt") return <p className="border-t border-border pt-3 text-xs text-text-faint">{g.head.title}</p>;
  if (g.head?.kind === "error") return <ErrorBanner>{g.head.title}</ErrorBanner>;
  return (
    <div>
      {g.head && <p className="whitespace-pre-wrap leading-relaxed"><Rich>{g.head.title}</Rich></p>}
      {g.tools.length > 0 && (
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="mt-1 flex w-full items-center gap-2 rounded-md py-1 text-left text-xs text-text-muted hover:text-text">
          <span className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}>›</span>
          <span>{summary(g.tools)}</span>
          {failed > 0 && <span className="text-status-waiting">{failed} failed</span>}
        </button>
      )}
      {open && (
        <ul className="ml-1 border-l border-border pl-3">
          {g.tools.map((t) => <ToolView key={t.id} t={t} live={live} />)}
        </ul>
      )}
      {!open && live && last && !last.finishedAt && (
        <p className="ml-1 flex min-w-0 items-center gap-2 border-l border-border pl-3 text-xs">
          <span className="h-1.5 w-1.5 flex-shrink-0 animate-pulse rounded-full bg-status-running" />
          <span className="truncate font-mono text-text-muted">{last.title}</span>
          <span className="flex-shrink-0 text-text-faint">{duration(last.at, null)}</span>
        </p>
      )}
    </div>
  );
}

function ToolView({ t, live }: { t: Step; live: boolean }) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState<{ detail: string | null; output: string | null } | null>(null);
  useEffect(() => {
    if (open) teamApi.step(t.id).then(setBody).catch((e) => setBody({ detail: null, output: e.message }));
  }, [open, t.finishedAt]);
  const mark = t.failed ? "bg-status-waiting" : t.finishedAt ? "bg-status-idle" : live ? "animate-pulse bg-status-running" : "bg-status-idle";
  return (
    <li>
      <button disabled={!t.more} onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full min-w-0 items-center gap-2 py-1 text-left text-xs text-text-muted enabled:hover:text-text">
        <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${mark}`} />
        <span className={`min-w-0 flex-1 truncate ${t.tool === "Bash" ? "font-mono" : ""}`}>{t.title}</span>
        {t.finishedAt && t.finishedAt - t.at > 5000 && <span className="flex-shrink-0 text-text-faint">{duration(t.at, t.finishedAt)}</span>}
      </button>
      {open && body && (
        <div className="mb-2 space-y-2">
          {body.detail && <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-bg-panel p-3 font-mono text-xs">{body.detail}</pre>}
          {body.output && <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border p-3 font-mono text-xs text-text-muted">{body.output}</pre>}
        </div>
      )}
    </li>
  );
}

const DECISION: Record<string, string> = { accept: "Accepted", decline: "Declined", not_a_bug: "Not a bug", no_change: "No change", approve: "Approved", request_changes: "Changes requested", done: "Done", blocked: "Needs your decision", not_reproducible: "Not reproduced", no_changes: "Nothing to change" };

export function Result({ r }: { r: any }) {
  const decision = r.decision ?? r.verdict ?? r.status;
  const blocks: [string, string | undefined][] = [
    ["", r.summary || r.report || r.reason],
    ["Question", r.question],
    ["What is needed", r.missing],
    ["Plan", r.plan],
    ["How it was checked", r.tests],
    ["Changelog", r.changelog],
    ["Notes for the tester", r.tester_notes],
  ];
  const list: string[] = [
    ...(r.findings ?? []).map((f: any) => `${f.severity === "blocking" ? "Blocking" : "Suggestion"}${f.file ? ` (${f.file}${f.line ? `:${f.line}` : ""})` : ""}: ${f.comment}`),
    ...(r.results ?? []).map((x: any) => `#${x.issue} ${x.status}: ${x.notes}`),
    ...(r.bugs ?? []).map((b: any) => `${b.title} (${b.severity})`),
  ];
  return (
    <div className="mt-4 space-y-3 rounded-xl border border-border bg-bg-elevated p-4 text-sm">
      <p className="font-semibold">
        Result{decision ? `: ${DECISION[decision] ?? decision}` : r.version ? `: version ${r.version}` : ""}
      </p>
      {r.title && <p>{r.title}</p>}
      {blocks.map(([label, text]) => text && (
        <div key={label}>
          {label && <p className="mb-0.5 text-xs text-text-faint">{label}</p>}
          <p className="whitespace-pre-wrap leading-relaxed text-text-muted"><Rich>{text}</Rich></p>
        </div>
      ))}
      {list.length > 0 && <ul className="list-disc space-y-1.5 pl-5 text-text-muted">{list.map((x, i) => <li key={i} className="whitespace-pre-wrap"><Rich>{x}</Rich></li>)}</ul>}
    </div>
  );
}

// The agents write light Markdown; bold and code are enough to make it readable.
function Rich({ children }: { children: string }) {
  return children.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).map((s, i) =>
    i % 2 === 0 ? s : s[0] === "`" ? <code key={i} className="rounded bg-bg-panel px-1 font-mono text-[0.9em]">{s.slice(1, -1)}</code> : <strong key={i} className="font-semibold text-text">{s.slice(2, -2)}</strong>,
  );
}

export function duration(from: number, to: number | null) {
  const s = Math.max(0, Math.round(((to ?? Date.now()) - from) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}
