import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { markSeen, setViewing } from "../attention.ts";
import { onStatusEvent } from "../store.ts";
import { AGENT_LABELS, ago, agoText, displayStatus, STATUS_LABEL } from "../status.ts";
import type { SessionState, Workspace, WorkspaceInfo } from "../types.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { DiffView } from "./DiffView.tsx";
import { Terminal, type TerminalHandle } from "./Terminal.tsx";
import { BranchIcon, CopyIcon, ExternalIcon, StatusDot, Tab, toast } from "./ui.tsx";
import { useWorkspaceActions } from "./WorkspaceActions.tsx";

// Ready-made messages for recurring steps. They're put into the prompt box (not sent) so they
// can be adjusted first.
const QUICK_PROMPTS: { label: string; git: boolean; text: (base: string) => string }[] = [
  {
    label: "Commit & push",
    git: true,
    text: () => "Commit all your changes with a clear, conventional commit message and push the branch to origin.",
  },
  {
    label: "Create PR",
    git: true,
    text: (base) =>
      `Push the branch and create a pull request in Azure DevOps targeting ${base}. Use a concise title and a description that summarizes the changes and how to test them. Reply with the PR link.`,
  },
  {
    label: "Address PR comments",
    git: true,
    text: () => "Read the review comments on this branch's pull request, address each of them in code, reply to the threads, and push.",
  },
  {
    label: "Run tests",
    git: true,
    text: () => "Run the project's tests and linters, fix any failures caused by your changes, and summarize the results.",
  },
  {
    label: "Summarize",
    git: false,
    text: () => "Summarize what you've done so far, what's left, and anything you need from me.",
  },
];

const END_REASON: Record<string, string> = {
  stopped: "The agent was stopped",
  exited: "The agent exited",
  idle: "The agent was stopped after a long idle period",
  restarted: "Restarting…",
  "server-shutdown": "The agent was stopped when the server restarted",
  archived: "Archived",
};

const copy = (text: string) =>
  navigator.clipboard?.writeText(text).then(
    () => toast("Copied", "info"),
    () => toast("Couldn't copy — the clipboard needs HTTPS or localhost"),
  );

// One workspace: status strip, terminal (+ what to do when no agent is running), prompt box
// with quick prompts, and the diff. Used by the task page and the workspace page alike.
export function WorkspacePanel({ workspace: w, header }: { workspace: Workspace; header?: React.ReactNode }) {
  const actions = useWorkspaceActions();
  const termRef = useRef<TerminalHandle>(null);
  const [tab, setTab] = useState<"terminal" | "diff">("terminal");
  const [session, setSession] = useState<SessionState | null>(null);
  const [connected, setConnected] = useState(true);
  const [info, setInfo] = useState<WorkspaceInfo | null>(null);
  const [diffKey, setDiffKey] = useState(0);
  const [prompt, setPrompt] = useState("");
  const [starting, setStarting] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [, setTick] = useState(0);
  const infoLoadedAt = useRef(0);

  const archived = w.status === "archived";
  const isGit = w.kind !== "scratch";
  const live = session ? session.live : !!w.live;
  const status = displayStatus({ status: w.status, live, runtimeStatus: w.runtimeStatus });
  const base = info?.baseRef || w.baseBranch;

  const loadInfo = useCallback(
    (force = false) => {
      if (archived) return;
      if (!force && Date.now() - infoLoadedAt.current < 5000) return;
      infoLoadedAt.current = Date.now();
      api.workspaceInfo(w.id).then(setInfo, () => {});
    },
    [w.id, archived],
  );

  useEffect(() => {
    setInfo(null);
    setSession(null);
    setTab("terminal");
    setPrompt("");
    loadInfo(true);
    const t = setInterval(() => loadInfo(), 60_000);
    return () => clearInterval(t);
  }, [w.id, archived, loadInfo]);

  // The agent finished a stretch of work — the numbers and the diff are probably stale.
  useEffect(
    () =>
      onStatusEvent((e) => {
        if (e.workspaceId !== w.id || (e.live && e.runtimeStatus !== "waiting-for-input")) return;
        loadInfo();
        setDiffKey((k) => k + 1);
      }),
    [w.id, loadInfo],
  );

  // What's on screen counts as seen — no attention badge or notification for it.
  useEffect(() => {
    setViewing(w.id);
    return () => setViewing(null);
  }, [w.id]);
  useEffect(() => {
    const mark = () => document.visibilityState === "visible" && markSeen(w.id, w.runtimeStatusAt);
    mark();
    document.addEventListener("visibilitychange", mark);
    window.addEventListener("focus", mark);
    return () => {
      document.removeEventListener("visibilitychange", mark);
      window.removeEventListener("focus", mark);
    };
  }, [w.id, w.runtimeStatusAt]);

  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const start = async (opts: { fresh?: boolean } = {}) => {
    setStarting(true);
    try {
      await actions.start(w, opts);
    } finally {
      setStarting(false);
      setTimeout(() => termRef.current?.focus(), 50);
    }
  };

  const send = () => {
    const text = prompt.trim();
    if (!text || !live) return;
    termRef.current?.submit(text);
    setPrompt("");
    setTab("terminal");
  };

  const statusAt = live || !session ? w.runtimeStatusAt : session.runtimeStatusAt ?? w.runtimeStatusAt;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">{header}</div>
        <div className="flex flex-shrink-0 items-center gap-1">
          <Tab active={tab === "terminal"} onClick={() => setTab("terminal")}>
            Terminal
          </Tab>
          {isGit && (
            <Tab active={tab === "diff"} onClick={() => setTab("diff")}>
              Diff{info && info.files > 0 ? ` (${info.files})` : ""}
            </Tab>
          )}
        </div>
      </div>

      {/* status strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-bg-panel/40 px-3 py-1.5 text-xs">
        <span className="flex items-center gap-1.5">
          <StatusDot status={status} pulse={status === "working"} />
          <span className="text-text">{STATUS_LABEL[status]}</span>
          {statusAt && <span className="text-text-faint">· {ago(statusAt)}</span>}
        </span>
        <span className="text-text-muted">{AGENT_LABELS[w.agentType] || w.agentType}</span>
        {live && (session?.tokens || w.tokens) && (
          <span className="text-text-faint" title="As reported by the agent's own status line">
            {session?.tokens || w.tokens} tokens
          </span>
        )}
        {isGit && (
          <button
            onClick={() => copy(info?.branch || w.branch)}
            title="Copy branch name"
            className="group flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 font-mono text-text-muted hover:bg-bg-hover hover:text-text"
          >
            <BranchIcon />
            <span className="truncate">
              {(info?.detached ?? w.detached) ? `detached @ ${info?.branch || w.branch}` : info?.branch || w.branch}
            </span>
            <span className="text-text-faint">→ {base}</span>
            <span className="hover-reveal">
              <CopyIcon />
            </span>
          </button>
        )}
        {isGit && info && (
          <span className="font-mono text-text-muted" title={`Commits ahead of / behind ${base}`}>
            ↑{info.ahead} ↓{info.behind}
          </span>
        )}
        {isGit && info && info.files > 0 && (
          <span className="font-mono" title="Changes since the work started (committed + uncommitted)">
            <span className="text-text-muted">{info.files} file{info.files === 1 ? "" : "s"}</span>{" "}
            <span className="text-status-running">+{info.additions}</span> <span className="text-status-exited">−{info.deletions}</span>
          </span>
        )}
        {isGit && info && info.uncommitted > 0 && <span className="text-status-waiting">{info.uncommitted} uncommitted</span>}
        <div className="ml-auto flex flex-wrap items-center gap-0.5">
          {live && !archived && (
            <>
              <button className="btn-ghost" onClick={() => actions.restart(w)} title="Restart the agent, continuing the conversation when possible">
                Restart
              </button>
              <button className="btn-ghost" onClick={() => (session && !session.canResume ? setConfirmStop(true) : actions.stop(w))}>
                Stop
              </button>
            </>
          )}
          {w.worktreePath && !archived && (
            <>
              <a
                className="btn-ghost"
                href={`cursor://file/${w.worktreePath.replace(/\\/g, "/")}`}
                title="Open this folder in Cursor (works on the computer running agent-board)"
              >
                <ExternalIcon /> Open in Cursor
              </a>
              <button className="btn-ghost" onClick={() => copy(w.worktreePath!)} title={w.worktreePath}>
                <CopyIcon size={12} /> Path
              </button>
            </>
          )}
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <div className={`absolute inset-0 ${tab === "terminal" ? "" : "invisible"}`}>
          <Terminal ref={termRef} workspaceId={w.id} onState={setSession} onConnection={setConnected} />
        </div>
        {tab === "diff" && isGit && (
          <div className="absolute inset-0 overflow-hidden bg-bg">
            {archived ? (
              <div className="p-8 text-center text-text-muted">The worktree is archived — resume it to see its diff.</div>
            ) : (
              <DiffView workspaceId={w.id} baseRef={base} refreshKey={diffKey} />
            )}
          </div>
        )}
        {!connected && tab === "terminal" && (
          <div className="absolute right-3 top-2 rounded-md bg-status-waiting/20 px-2 py-1 text-xs text-status-waiting">Reconnecting…</div>
        )}
        {tab === "terminal" && (archived || (session && !session.live)) && (
          <div className="absolute inset-x-0 bottom-0 border-t border-border bg-bg-elevated/95 px-4 py-3 backdrop-blur-sm">
            {archived ? (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className="text-text-muted">
                  {isGit ? "Archived — the worktree was removed from disk." : "Archived."} The conversation above is kept.
                </span>
                <button className="btn-primary ml-auto" onClick={() => actions.resume(w)}>
                  Resume workspace
                </button>
              </div>
            ) : session!.starting || starting ? (
              <div className="flex items-center gap-2 text-sm text-text-muted">
                <StatusDot status="working" pulse /> Starting the agent…
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="text-text">
                    {session!.hasRun ? END_REASON[session!.reason ?? ""] ?? "The agent isn't running" : "The agent hasn't been started yet"}
                    {session!.hasRun && statusAt && <span className="text-text-faint"> · {agoText(statusAt)}</span>}
                  </div>
                  {session!.error && <div className="mt-0.5 text-xs text-status-exited">{session!.error}</div>}
                  {session!.hasRun && !session!.canResume && (
                    <div className="mt-0.5 text-xs text-text-faint">This agent can't resume its previous conversation — starting opens a new one.</div>
                  )}
                </div>
                {session!.hasRun ? (
                  <>
                    <button
                      className="btn-secondary"
                      onClick={() => start({ fresh: true })}
                      title="A new conversation that starts again from the task description"
                    >
                      Start over
                    </button>
                    <button className="btn-primary" onClick={() => start()}>
                      {session!.canResume ? "Resume conversation" : "New conversation"}
                    </button>
                  </>
                ) : (
                  <button className="btn-primary" onClick={() => start()}>
                    Start agent
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {!archived && (
        <div className="border-t border-border bg-bg-elevated/60 px-2 pb-2 pt-1.5">
          <div className="mb-1.5 flex gap-1 overflow-x-auto">
            {QUICK_PROMPTS.filter((q) => isGit || !q.git).map((q) => (
              <button
                key={q.label}
                onClick={() => setPrompt(q.text(base || "the default branch"))}
                className="flex-shrink-0 rounded-full border border-border px-2.5 py-0.5 text-xs text-text-muted transition-colors hover:border-border-strong hover:bg-bg-hover hover:text-text"
              >
                {q.label}
              </button>
            ))}
          </div>
          <div className="flex items-end gap-2">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={Math.min(6, Math.max(1, prompt.split("\n").length))}
              placeholder={live ? "Message the agent…  (Ctrl+Enter to send)" : "Start the agent to send it messages"}
              className="input mt-0 resize-none font-mono"
            />
            <button onClick={send} disabled={!live || !prompt.trim()} className="btn-primary flex-shrink-0">
              Send
            </button>
          </div>
        </div>
      )}

      {confirmStop && (
        <ConfirmDialog
          title="Stop the agent?"
          body="This agent can't resume a stopped conversation — starting it again opens a new one."
          confirmLabel="Stop agent"
          onCancel={() => setConfirmStop(false)}
          onConfirm={async () => {
            await actions.stop(w);
            setConfirmStop(false);
          }}
        />
      )}
    </div>
  );
}
