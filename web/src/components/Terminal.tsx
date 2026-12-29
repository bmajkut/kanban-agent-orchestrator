import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { SessionState } from "../types.ts";

export interface TerminalHandle {
  // Sends text as one message (bracketed paste when the agent enabled it), then Enter.
  submit: (text: string) => void;
  focus: () => void;
}

// Live agent terminal: WebSocket <-> PTY, with server-side buffer replay. Binary frames carry the
// terminal output, text frames JSON control messages (session state). Reconnects on its own
// (server restart, network blip); connecting never starts an agent.
//
// `controlSize` (default true): this terminal fits its box and resizes the PTY to match.
// With `controlSize={false}` (Monitor tiles that aren't the active one) it never resizes the
// PTY — it renders at the session's own geometry (`ptySize`) and is scaled down to fit, so a
// small tile can't squash the agent's TUI for the full-screen view.
//
// With `jobId` it shows a team agent's action log (read-only).
export const Terminal = forwardRef<
  TerminalHandle,
  {
    workspaceId?: string;
    jobId?: string;
    controlSize?: boolean;
    ptySize?: { cols: number; rows: number } | null;
    onFocus?: () => void;
    onState?: (s: SessionState) => void;
    onConnection?: (connected: boolean) => void;
  }
>(function Terminal({ workspaceId, jobId, controlSize = true, ptySize, onFocus, onState, onConnection }, ref) {
  const boxRef = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLDivElement>(null);
  const handle = useRef<{ term: XTerm; send: (msg: object) => void } | null>(null);
  const controlRef = useRef(controlSize);
  const sizeRef = useRef(ptySize);
  const layoutRef = useRef<() => void>(() => {});
  sizeRef.current = ptySize;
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
    if (!el.current || !boxRef.current) return;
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

    let ws: WebSocket | null = null;
    let disposed = false;
    let retry = 0;
    let retryTimer: number | undefined;
    const send = (msg: object) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    };
    const sendResize = () => send({ type: "resize", cols: term.cols, rows: term.rows });
    handle.current = { term, send };

    // Lay out for the current mode: fit + resize the PTY, or mirror the PTY size and scale.
    const layout = () => {
      const inner = el.current;
      const box = boxRef.current;
      if (!inner || !box) return;
      try {
        if (controlRef.current) {
          inner.style.transform = "";
          inner.style.width = "100%";
          inner.style.height = "100%";
          fit.fit();
          sendResize();
        } else {
          const size = sizeRef.current;
          if (size && (term.cols !== size.cols || term.rows !== size.rows)) term.resize(size.cols, size.rows);
          const screen = inner.querySelector(".xterm-screen") as HTMLElement | null;
          const w = screen?.offsetWidth || box.clientWidth;
          const h = screen?.offsetHeight || box.clientHeight;
          inner.style.width = `${w}px`;
          inner.style.height = `${h}px`;
          const scale = Math.min(1, box.clientWidth / w, box.clientHeight / h);
          inner.style.transformOrigin = "top left";
          inner.style.transform = `scale(${scale})`;
        }
      } catch {
        /* not visible yet / renderer not ready */
      }
    };
    layoutRef.current = layout;
    layout();

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const query = jobId ? `jobId=${encodeURIComponent(jobId)}` : `workspaceId=${encodeURIComponent(workspaceId ?? "")}`;
      const sock = new WebSocket(`${proto}://${location.host}/ws?${query}`);
      sock.binaryType = "arraybuffer";
      ws = sock;
      let fresh = true;
      let live: boolean | null = null;
      sock.onopen = () => {
        retry = 0;
        cbs.current.onConnection?.(true);
        if (controlRef.current) sendResize();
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
    const ro = new ResizeObserver(() => layout());
    ro.observe(boxRef.current);
    window.addEventListener("resize", layout);

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      ro.disconnect();
      window.removeEventListener("resize", layout);
      dataSub.dispose();
      ws?.close();
      term.dispose();
      handle.current = null;
    };
  }, [workspaceId, jobId]);

  // Switching mode (tile became / stopped being the active one) or the PTY size changed.
  useEffect(() => {
    controlRef.current = controlSize;
    layoutRef.current();
    if (controlSize) handle.current?.term.focus();
  }, [controlSize, ptySize?.cols, ptySize?.rows]);

  return (
    <div ref={boxRef} className="h-full w-full overflow-hidden bg-bg p-1" onMouseDown={onFocus}>
      <div ref={el} className="h-full w-full" />
    </div>
  );
});
