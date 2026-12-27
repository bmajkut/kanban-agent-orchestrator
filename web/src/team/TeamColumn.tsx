import { useState } from "react";
import { navigate } from "../router.ts";
import { AgentModal } from "./AgentModal.tsx";
import { TRIGGER_LABEL, teamApi, type Agent } from "./teamApi.ts";

const CORE_WHEN: Record<string, string> = {
  triage: "nowe issue lub komentarz",
  developer: "zaakceptowany task",
  reviewer: "nowa wersja PR",
  release: "zmergowane zmiany",
  tester: "wdrożenie na staging",
};

export function TeamColumn({ projectId, agents, enabled, reload }: { projectId: string; agents: Agent[]; enabled: boolean; reload: () => void }) {
  const [open, setOpen] = useState<Agent | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const prAgents = agents.filter((a) => a.enabled && (a.role === "reviewer" || a.trigger === "pr_version")).length;
  return (
    <div className="flex w-72 flex-shrink-0 flex-col rounded-xl border border-accent/30 bg-bg-elevated">
      <div className="flex items-center justify-between px-3 pb-1.5 pt-2.5">
        <span className="text-sm font-semibold">Zespół</span>
        <span className="text-xs text-text-faint">{agents.length === 0 ? "" : enabled ? "aktywny" : "wyłączony"}</span>
      </div>
      {agents.length === 0 ? (
        <div className="p-3 text-sm text-text-muted">
          <p>Zespół agentów, który sam prowadzi projekt: ocenia issues, realizuje je, sprawdza, wydaje i testuje.</p>
          {error && <p className="mt-2 text-status-exited">{error}</p>}
          <button onClick={() => teamApi.createTeam(projectId).then(reload).catch((e) => setError(e.message))} className="mt-3 w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-hover">
            Utwórz zespół
          </button>
          <p className="mt-2 text-xs text-text-faint">Nic się nie uruchomi, dopóki nie włączysz automatyzacji.</p>
        </div>
      ) : (
        <>
          <button onClick={() => setOpen("new")} className="mx-2 mb-2 rounded-lg border border-dashed border-border px-2 py-1.5 text-left text-sm text-text-faint transition-colors hover:border-border-strong hover:bg-bg-hover hover:text-text">
            + Agent
          </button>
          <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
            {agents.map((a) => (
              <div key={a.id} role="button" tabIndex={0} onClick={() => setOpen(a)} onKeyDown={(e) => e.key === "Enter" && setOpen(a)} className={`cursor-pointer rounded-lg border border-border bg-bg-panel p-3 transition-all hover:border-border-strong hover:bg-bg-hover ${a.blocked ? "opacity-60" : ""}`}>
                <div className="flex items-center gap-2">
                  <span className={`h-2 w-2 flex-shrink-0 rounded-full ${a.current ? "animate-pulse bg-status-running" : "bg-status-idle"}`} />
                  <span className="truncate text-sm font-medium">{a.name}</span>
                  {a.blocking && <span className="ml-auto rounded bg-bg px-1.5 text-[11px] text-text-faint">blokuje PR</span>}
                </div>
                <div className="mt-1 text-xs text-text-faint">{a.kind === "core" ? CORE_WHEN[a.role] : TRIGGER_LABEL[a.trigger!]}</div>
                <div className="mt-1.5 flex items-center gap-2 text-xs text-text-muted">
                  {a.blocked ?? (a.current ? "pracuje" : "wolny")}
                  {a.queued > 0 && <span>· czeka: {a.queued}</span>}
                  {a.current?.workspaceId && (
                    <button onClick={(e) => { e.stopPropagation(); navigate(`/workspaces/${a.current!.workspaceId}`); }} className="ml-auto text-accent hover:underline">
                      podgląd
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {open && <AgentModal projectId={projectId} agent={open === "new" ? null : (agents.find((a) => a.id === open.id) ?? open)} prAgents={prAgents} onClose={() => setOpen(null)} onSaved={reload} />}
    </div>
  );
}
