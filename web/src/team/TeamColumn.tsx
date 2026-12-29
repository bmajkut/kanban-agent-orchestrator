import { useState } from "react";
import { navigate } from "../router.ts";
import type { Stage } from "../types.ts";
import { Tooltip } from "../ui.tsx";
import { AgentModal } from "./AgentModal.tsx";
import { AutomationModal, IssuesModal } from "./ProjectTeam.tsx";
import { TRIGGER_LABEL, teamApi, type Agent, type Automation } from "./teamApi.ts";

const CORE_WHEN: Record<string, string> = {
  triage: "new issue or comment",
  developer: "accepted task",
  reviewer: "new PR version",
  release: "merged changes",
  tester: "staging deploy",
};

export function TeamColumn({ projectId, agents, auto, stages, reload, onBoardChanged }: { projectId: string; agents: Agent[]; auto: Automation | null; stages: Stage[]; reload: () => void; onBoardChanged: () => void }) {
  const enabled = !!auto?.enabled;
  const [panel, setPanel] = useState<"automation" | "issues" | null>(null);
  const [open, setOpen] = useState<Agent | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const prAgents = agents.filter((a) => a.enabled && (a.role === "reviewer" || a.trigger === "pr_version")).length;
  return (
    <div className="flex w-72 flex-shrink-0 flex-col rounded-xl border border-accent/30 bg-bg-elevated">
      <div className="flex items-center justify-between px-3 pb-1.5 pt-2.5">
        <span className="text-sm font-semibold">Team</span>
        {agents.length > 0 && (
          <div className="flex items-center gap-0.5 text-xs text-text-muted">
            <button onClick={() => setPanel("issues")} className="rounded-md px-2 py-1 hover:bg-bg-hover hover:text-text">Issues</button>
            <button onClick={() => setPanel("automation")} className="flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-bg-hover hover:text-text">
              <span className={`h-1.5 w-1.5 rounded-full ${enabled && auto?.lastError ? "bg-status-exited" : enabled ? "bg-status-running" : "bg-status-idle"}`} />
              Automation {enabled ? "on" : "off"}
            </button>
          </div>
        )}
      </div>
      {agents.length === 0 ? (
        <div className="p-3 text-sm text-text-muted">
          <p>A team of agents that runs the project on its own: it assesses issues, implements them, reviews, releases and tests.</p>
          {error && <p className="mt-2 text-status-exited">{error}</p>}
          <button onClick={() => teamApi.createTeam(projectId).then(reload).catch((e) => setError(e.message))} className="mt-3 w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-hover">
            Create team
          </button>
          <p className="mt-2 text-xs text-text-faint">Nothing runs until you turn automation on.</p>
        </div>
      ) : (
        <>
          {auto && !enabled && (
            <div className="mx-2 mb-2 rounded-lg border border-status-waiting/40 bg-status-waiting/10 p-3 text-sm">
              <p className="font-medium text-status-waiting">Automation is off</p>
              <p className="mt-0.5 text-xs text-text-muted">The agents don't read GitHub or start any work.</p>
              <button onClick={() => setPanel("automation")} className="mt-2 w-full rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover">
                Turn on…
              </button>
            </div>
          )}
          {enabled && auto?.lastError && (
            <button onClick={() => setPanel("automation")} className="mx-2 mb-2 rounded-lg border border-status-exited/40 bg-status-exited/10 p-3 text-left text-xs">
              <span className="block text-sm font-medium text-status-exited">Problem reading GitHub</span>
              <span className="mt-0.5 line-clamp-3 break-words text-text-muted">{auto.lastError}</span>
            </button>
          )}
          <button onClick={() => setOpen("new")} className="mx-2 mb-2 rounded-lg border border-dashed border-border px-2 py-1.5 text-left text-sm text-text-faint transition-colors hover:border-border-strong hover:bg-bg-hover hover:text-text">
            + Agent
          </button>
          <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
            {agents.map((a) => (
              <div key={a.id} role="button" tabIndex={0} onClick={() => setOpen(a)} onKeyDown={(e) => e.key === "Enter" && setOpen(a)} className={`cursor-pointer rounded-lg border border-border bg-bg-panel p-3 transition-all hover:border-border-strong hover:bg-bg-hover ${a.blocked ? "opacity-60" : ""}`}>
                <div className="flex items-center gap-2">
                  <span className={`h-2 w-2 flex-shrink-0 rounded-full ${a.current ? "animate-pulse bg-status-running" : "bg-status-idle"}`} />
                  <span className="truncate text-sm font-medium">{a.name}</span>
                  {a.blocking && <Tooltip className="ml-auto" text="A PR is not ready for merge until this agent approves it."><span className="rounded bg-bg px-1.5 text-[11px] text-text-faint">must approve</span></Tooltip>}
                </div>
                <div className="mt-1 text-xs text-text-faint">{a.kind === "core" ? CORE_WHEN[a.role] : TRIGGER_LABEL[a.trigger!]}</div>
                <div className="mt-1.5 flex items-center gap-2 text-xs text-text-muted">
                  {a.blocked ?? (a.current ? "working" : "idle")}
                  {a.queued > 0 && <span>· queued: {a.queued}</span>}
                  {a.current?.workspaceId && (
                    <button onClick={(e) => { e.stopPropagation(); navigate(`/workspaces/${a.current!.workspaceId}`); }} className="ml-auto text-accent hover:underline">
                      watch
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {panel === "automation" && <AutomationModal projectId={projectId} stages={stages} onClose={() => setPanel(null)} onChanged={reload} />}
      {panel === "issues" && <IssuesModal projectId={projectId} enabled={enabled} onClose={() => setPanel(null)} onChanged={onBoardChanged} />}
      {open && <AgentModal projectId={projectId} agent={open === "new" ? null : (agents.find((a) => a.id === open.id) ?? open)} prAgents={prAgents} onClose={() => setOpen(null)} onSaved={reload} />}
    </div>
  );
}
