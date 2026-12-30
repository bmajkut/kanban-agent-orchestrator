import { useSyncExternalStore } from "react";
import { api } from "./api.ts";
import type { RuntimeStatus, Workspace } from "./types.ts";

// All active workspaces with live statuses, kept current by the server's /ws/events push
// channel (plus a slow safety refetch) — one source for the sidebar, the board's status chips,
// attention tracking and notifications.

export interface StatusEvent {
  type: "status";
  workspaceId: string;
  live: boolean;
  runtimeStatus: RuntimeStatus;
  runtimeStatusAt: number | null;
  tokens: string | null;
  notify?: boolean;
}

interface Snapshot {
  workspaces: Workspace[];
  loaded: boolean;
  connected: boolean;
  // Bumped whenever workspaces were created/archived/resumed/deleted (here or in another tab).
  changes: number;
}

let snap: Snapshot = { workspaces: [], loaded: false, connected: false, changes: 0 };
const listeners = new Set<() => void>();
const statusListeners = new Set<(e: StatusEvent, ws: Workspace | undefined) => void>();

function update(next: Partial<Snapshot>) {
  snap = { ...snap, ...next };
  listeners.forEach((l) => l());
}

let fetching: Promise<void> | null = null;
export function refreshWorkspaces(): Promise<void> {
  fetching ??= api
    .listWorkspacesAll()
    .then((workspaces) => update({ workspaces, loaded: true }))
    .catch(() => {})
    .finally(() => {
      fetching = null;
    });
  return fetching;
}

// Call after a local change that affects workspaces/tasks (the server also broadcasts one).
export function notifyChanged() {
  update({ changes: snap.changes + 1 });
  refreshWorkspaces();
}

function applyStatus(e: StatusEvent) {
  const i = snap.workspaces.findIndex((w) => w.id === e.workspaceId);
  if (i < 0) {
    refreshWorkspaces();
    statusListeners.forEach((l) => l(e, undefined));
    return;
  }
  const next: Workspace = {
    ...snap.workspaces[i],
    live: e.live,
    runtimeStatus: e.runtimeStatus,
    runtimeStatusAt: e.runtimeStatusAt,
    tokens: e.tokens,
  };
  const list = snap.workspaces.slice();
  list[i] = next;
  update({ workspaces: list });
  statusListeners.forEach((l) => l(e, next));
}

let started = false;
let retry = 0;

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws/events`);
  ws.onopen = () => {
    retry = 0;
    update({ connected: true });
    refreshWorkspaces();
  };
  ws.onmessage = (m) => {
    let e: any;
    try {
      e = JSON.parse(m.data);
    } catch {
      return;
    }
    if (e.type === "status") applyStatus(e);
    else if (e.type === "changed") {
      update({ changes: snap.changes + 1 });
      refreshWorkspaces();
    }
  };
  ws.onclose = () => {
    update({ connected: false });
    setTimeout(connect, Math.min(15_000, 500 * 2 ** retry++));
  };
}

export function startStore() {
  if (started) return;
  started = true;
  connect();
  refreshWorkspaces();
  setInterval(refreshWorkspaces, 30_000);
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useStore(): Snapshot {
  return useSyncExternalStore(subscribe, () => snap);
}

export function getWorkspace(id: string): Workspace | undefined {
  return snap.workspaces.find((w) => w.id === id);
}

export function onStatusEvent(fn: (e: StatusEvent, ws: Workspace | undefined) => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}
