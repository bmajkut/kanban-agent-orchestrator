// In-process event bus pushed to browsers over /ws/events, replacing UI polling.
export type BoardEvent =
  | {
      type: "status";
      workspaceId: string;
      live: boolean;
      runtimeStatus: string;
      runtimeStatusAt: number | null;
      tokens: string | null;
      // The agent finished a stretch of its own work and is now waiting (not just a pause in
      // the user's typing) — the UI only raises a notification for these.
      notify?: boolean;
    }
  // Workspaces were created/archived/resumed/deleted — clients refetch their lists.
  | { type: "changed" };

type Listener = (event: BoardEvent) => void;
const listeners = new Set<Listener>();

export function onBoardEvent(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emitBoardEvent(event: BoardEvent): void {
  for (const l of listeners) {
    try {
      l(event);
    } catch {
      /* a broken subscriber must not break the emitter */
    }
  }
}
