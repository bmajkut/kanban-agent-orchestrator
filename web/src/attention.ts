import { useSyncExternalStore } from "react";
import { navigate } from "./router.ts";
import { onStatusEvent } from "./store.ts";
import type { Workspace } from "./types.ts";

// "Who is waiting for me": a workspace needs attention when its agent is waiting for input
// and the user hasn't looked at it since it started waiting. What was seen is remembered per
// browser (localStorage), keyed by the status timestamp.

const SEEN_KEY = "agent-board:seen";
const SETTINGS_KEY = "agent-board:notify";

type Seen = Record<string, number>;
export interface NotifySettings {
  desktop: boolean;
  sound: boolean;
}

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable — works for this tab only */
  }
}

let seen: Seen = load<Seen>(SEEN_KEY, {});
let settings: NotifySettings = load<NotifySettings>(SETTINGS_KEY, { desktop: false, sound: false });
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

window.addEventListener("storage", (e) => {
  if (e.key === SEEN_KEY) seen = load<Seen>(SEEN_KEY, {});
  else if (e.key === SETTINGS_KEY) settings = load<NotifySettings>(SETTINGS_KEY, settings);
  else return;
  emit();
});

export function needsAttention(w: Workspace, seenMap: Seen = seen): boolean {
  return !!w.live && w.status === "active" && w.runtimeStatus === "waiting-for-input" && (w.runtimeStatusAt ?? 0) > (seenMap[w.id] ?? 0);
}

export function markSeen(workspaceId: string, statusAt: number | null | undefined) {
  const at = statusAt ?? Math.floor(Date.now() / 1000);
  if ((seen[workspaceId] ?? 0) >= at) return;
  seen = { ...seen, [workspaceId]: at };
  save(SEEN_KEY, seen);
  emit();
}

export function useSeen(): Seen {
  return useSyncExternalStore(subscribe, () => seen);
}

export function useNotifySettings(): NotifySettings {
  return useSyncExternalStore(subscribe, () => settings);
}

export const notificationsSupported = () => typeof Notification !== "undefined" && window.isSecureContext;

export async function setNotifySettings(next: Partial<NotifySettings>) {
  if (next.desktop && notificationsSupported() && Notification.permission !== "granted") {
    const p = await Notification.requestPermission().catch(() => "denied" as NotificationPermission);
    if (p !== "granted") next = { ...next, desktop: false };
  }
  if (next.sound) primeAudio();
  settings = { ...settings, ...next };
  save(SETTINGS_KEY, settings);
  emit();
}

// The workspace whose panel is on screen — its own notifications are pointless while the user
// is looking at it.
let viewing: string | null = null;
export function setViewing(id: string | null) {
  viewing = id;
}

let audio: AudioContext | null = null;
function primeAudio() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") audio.resume().catch(() => {});
  } catch {
    /* no audio */
  }
}

function beep() {
  try {
    primeAudio();
    if (!audio) return;
    const t = audio.currentTime;
    for (const [freq, start] of [
      [880, 0],
      [1175, 0.14],
    ]) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.exponentialRampToValueAtTime(0.12, t + start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + 0.25);
      o.connect(g).connect(audio.destination);
      o.start(t + start);
      o.stop(t + start + 0.3);
    }
  } catch {
    /* no audio */
  }
}

let notifierStarted = false;
export function startNotifier() {
  if (notifierStarted) return;
  notifierStarted = true;
  // Browsers only allow audio after a user gesture — unlock it on the first click.
  window.addEventListener("pointerdown", () => settings.sound && primeAudio(), { once: true });
  onStatusEvent((e, ws) => {
    if (!e.notify || !ws) return;
    const watching = viewing === ws.id && document.visibilityState === "visible" && document.hasFocus();
    if (watching) return;
    if (settings.sound) beep();
    if (settings.desktop && notificationsSupported() && Notification.permission === "granted") {
      const n = new Notification(`${ws.name} is waiting for you`, {
        body: [ws.projectName, ws.taskTitle].filter(Boolean).join(" · "),
        tag: ws.id,
      });
      n.onclick = () => {
        window.focus();
        navigate(`/workspaces/${ws.id}`);
        n.close();
      };
    }
  });
}
