import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";

// Żywy terminal agenta: WebSocket <-> PTY, z replay bufora po stronie serwera.
// Z `jobId` pokazuje przebieg akcji agenta (tylko do odczytu).
export function Terminal({ workspaceId, jobId }: { workspaceId?: string; jobId?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const term = new XTerm({
      fontFamily: "JetBrains Mono, monospace",
      fontSize: 13,
      theme: { background: "#0b0b0f", foreground: "#e6e6ec", cursor: "#7c6cf0" },
      cursorBlink: true,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(ref.current);
    fit.fit();

    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws?${jobId ? `jobId=${jobId}` : `workspaceId=${workspaceId}`}`);

    const sendResize = () => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
    };

    ws.onopen = () => sendResize();
    ws.onmessage = (e) => term.write(typeof e.data === "string" ? e.data : new Uint8Array(e.data));

    const dataSub = term.onData((data) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "input", data }));
    });

    const onResize = () => {
      try {
        fit.fit();
        sendResize();
      } catch {
        /* noop */
      }
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(ref.current);
    window.addEventListener("resize", onResize);

    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onResize);
      dataSub.dispose();
      ws.close();
      term.dispose();
    };
  }, [workspaceId, jobId]);

  return <div ref={ref} className="h-full w-full overflow-hidden bg-bg p-1" />;
}
