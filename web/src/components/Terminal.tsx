import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { SessionState } from "../types.ts";

export interface TerminalHandle {
  // Sends text as one message (bracketed paste when the agent enabled it), then Enter.
  submit: (text: string) => void;
  focus: () => void;
}

// Live agent terminal: WebSocket <-> PTY, with server-side buffer replay. Reconnects on its
// own (server restart, network blip); connecting never starts an agent.
export const Terminal = forwardRef<
  TerminalHandle,
  { workspaceId: string; onState?: (s: SessionState) => void; onConnection?: (connected: boolean) => void }
>(function Terminal({ workspaceId, onState, onConnection }, ref) {
  const el = useRef<HTMLDivElement>(null);
  const handle = useRef<{ term: XTerm; send: (msg: object) => void } | null>(null);
  const cbs = useRef({ onState, onConnection });
  cbs.current = { onState, onConnection };

  useImperativeHandle(
    ref,
    () => ({
      submit: (text) => {
        const h = handle.current;
        if (!h) return;
        h.term.paste(text);
        // Separately, so TUIs that treat a pasted newline as text still get a real Enter.
        setTimeout(() => h.send({ type: "input", data: "\r" }), 150);
      },
      focus: () => handle.current?.term.focus(),
    }),
    [],
  );

  useEffect(() => {
    if (!el.current) return;
    const term = new XTerm({
      fontFamily: "JetBrains Mono, monospace",
      fontSize: 13,
      theme: { background: "#0b0b0f", foreground: "#e6e6ec", cursor: "#7c6cf0" },
      cursorBlink: true,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el.current);
    try {
      fit.fit();
    } catch {
      /* not visible yet */
    }

    let ws: WebSocket | null = null;
    let disposed = false;
    let retry = 0;
    let retryTimer: number | undefined;
    const send = (msg: object) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    };
    handle.current = { term, send };

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const sock = new WebSocket(`${proto}://${location.host}/ws?workspaceId=${encodeURIComponent(workspaceId)}`);
      sock.binaryType = "arraybuffer";
      ws = sock;
      let fresh = true;
      let live: boolean | null = null;
      sock.onopen = () => {
        retry = 0;
        cbs.current.onConnection?.(true);
        send({ type: "resize", cols: term.cols, rows: term.rows });
      };
      sock.onmessage = (e) => {
        // Every (re)connection replays the screen from scratch.
        if (fresh) {
          term.reset();
          fresh = false;
        }
        if (typeof e.data !== "string") {
          term.write(new Uint8Array(e.data));
          return;
        }
        let msg: any;
        try {
          msg = JSON.parse(e.data);
        } catch {
          return;
        }
        if (msg.type !== "state") return;
        // A new agent session started while watching — its UI draws on a clean screen.
        if (live === false && msg.live) term.reset();
        live = msg.live;
        cbs.current.onState?.(msg as SessionState);
      };
      sock.onclose = () => {
        if (disposed) return;
        cbs.current.onConnection?.(false);
        retryTimer = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
      };
    };
    connect();

    const dataSub = term.onData((data) => send({ type: "input", data }));
    const onResize = () => {
      try {
        fit.fit();
        send({ type: "resize", cols: term.cols, rows: term.rows });
      } catch {
        /* hidden */
      }
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(el.current);

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      ro.disconnect();
      dataSub.dispose();
      ws?.close();
      term.dispose();
      handle.current = null;
    };
  }, [workspaceId]);

  return <div ref={el} className="h-full w-full overflow-hidden bg-bg p-1" />;
});
