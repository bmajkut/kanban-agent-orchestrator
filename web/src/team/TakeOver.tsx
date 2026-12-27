import { useState } from "react";
import type { Workspace } from "../types.ts";
import { Btn } from "../ui.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { teamApi } from "./teamApi.ts";

// An agent workspace is a preview; "Take over" stops the agent and opens its session in the terminal.
export function TakeOver({ workspace, onDone }: { workspace: Workspace; onDone?: () => void }) {
  const [ask, setAsk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!workspace.agentId || workspace.takenOver) return null;
  return (
    <>
      <Btn className="h-7 flex-shrink-0 !px-2 !py-0 !text-xs" onClick={() => setAsk(true)}>Take over</Btn>
      {ask && (
        <ConfirmDialog
          title="Take over the agent's session?"
          body={error ?? "The agent stops and you continue its conversation in the terminal. The task will wait for your decision; resuming it hands it back to the agent."}
          confirmLabel="Take over"
          onCancel={() => { setAsk(false); setError(null); }}
          onConfirm={async () => {
            try {
              await teamApi.takeOver(workspace.id);
              setAsk(false);
              onDone?.();
            } catch (e: any) {
              setError(e.message);
            }
          }}
        />
      )}
    </>
  );
}
