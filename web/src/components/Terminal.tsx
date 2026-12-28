import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";

// Live agent terminal: WebSocket <-> PTY, with server-side buffer replay.
//
// `controlSize` (default true): this terminal fits its box and resizes the PTY to match.
// With `controlSize={false}` (Monitor tiles that aren't the active one) it never resizes the
// PTY — it renders at the session's own geometry (`ptySize`) and is scaled down to fit, so a
// small tile can't squash the agent's TUI for the full-screen view.
//
// With `jobId` it shows a team agent's action log (read-only).
export function Terminal({
  workspaceId,
  jobId,
  controlSize = true,
  ptySize,
  onFocus,
}: {
  workspaceId?: string;
  jobId?: string;
  controlSize?: boolean;
  ptySize?: { cols: number; rows: number } | null;
  onFocus?: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const controlRef = useRef(controlSize);
  const sizeRef = useRef(ptySize);
  const layoutRef = useRef<() => void>(() => {});
  sizeRef.current = ptySize;

  useEffect(() => {
    if (!ref.current || !boxRef.current) return;
    const term = new XTerm({
      fontFamily: "JetBrains Mono, monospace",
      fontSize: 13,
      theme: { background: "#0b0b0f", foreground: "#e6e6ec", cursor: "#7c6cf0" },
      cursorBlink: true,
      scrollback: 5000,
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(ref.current);

    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws?${jobId ? `jobId=${jobId}` : `workspaceId=${workspaceId}`}`);

    const sendResize = () => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
    };

    // Lay out for the current mode: fit + resize the PTY, or mirror the PTY size and scale.
    const layout = () => {
      const el = ref.current;
      const box = boxRef.current;
      if (!el || !box) return;
      try {
        if (controlRef.current) {
          el.style.transform = "";
          el.style.width = "100%";
          el.style.height = "100%";
          fit.fit();
          sendResize();
        } else {
          const size = sizeRef.current;
          if (size && (term.cols !== size.cols || term.rows !== size.rows)) term.resize(size.cols, size.rows);
          const screen = el.querySelector(".xterm-screen") as HTMLElement | null;
          const w = screen?.offsetWidth || box.clientWidth;
          const h = screen?.offsetHeight || box.clientHeight;
          el.style.width = `${w}px`;
          el.style.height = `${h}px`;
          const scale = Math.min(1, box.clientWidth / w, box.clientHeight / h);
          el.style.transformOrigin = "top left";
          el.style.transform = `scale(${scale})`;
        }
      } catch {
        /* noop — e.g. renderer not ready yet */
      }
    };
    layoutRef.current = layout;
    layout();

    ws.onopen = () => {
      if (controlRef.current) sendResize();
    };
    ws.onmessage = (e) => term.write(typeof e.data === "string" ? e.data : new Uint8Array(e.data));

    const dataSub = term.onData((data) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "input", data }));
    });

    const ro = new ResizeObserver(() => layout());
    ro.observe(boxRef.current);
    window.addEventListener("resize", layout);

    return () => {
      ro.disconnect();
      window.removeEventListener("resize", layout);
      dataSub.dispose();
      ws.close();
      term.dispose();
      termRef.current = null;
    };
  }, [workspaceId, jobId]);

  // Switching mode (tile became / stopped being the active one) or the PTY size changed.
  useEffect(() => {
    controlRef.current = controlSize;
    layoutRef.current();
    if (controlSize) termRef.current?.focus();
  }, [controlSize, ptySize?.cols, ptySize?.rows]);

  return (
    <div ref={boxRef} className="h-full w-full overflow-hidden bg-bg p-1" onMouseDown={onFocus}>
      <div ref={ref} className="h-full w-full" />
    </div>
  );
}
