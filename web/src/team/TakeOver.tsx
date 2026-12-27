import { useState } from "react";
import type { Workspace } from "../types.ts";
import { Btn } from "../components/ui.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { teamApi } from "./teamApi.ts";

// Workspace agenta jest podglądem; „Przejmij” zatrzymuje agenta i otwiera jego sesję w terminalu.
export function TakeOver({ workspace, onDone }: { workspace: Workspace; onDone?: () => void }) {
  const [ask, setAsk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!workspace.agentId || workspace.takenOver) return null;
  return (
    <>
      <Btn onClick={() => setAsk(true)}>Przejmij</Btn>
      {ask && (
        <ConfirmDialog
          title="Przejąć sesję agenta?"
          body={error ?? "Agent przerwie pracę, a Ty będziesz kontynuować jego rozmowę w terminalu. Task poczeka na Twoją decyzję; „Wznów pracę” odda go z powrotem agentowi."}
          confirmLabel="Przejmij"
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
