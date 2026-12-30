import { useState } from "react";

interface Message { by: "reviewer" | "author" | "owner"; text: string; verdict?: "fixed" | "declined" | "resolved" | "open"; sha?: string }
interface Thread { n: number; agent: string; severity: "blocking" | "suggestion"; file?: string; line?: number; status: "open" | "resolved"; byOwner?: boolean; messages: Message[] }

const VERDICT = { fixed: "fixed", declined: "not changing", resolved: "accepted", open: "still open" };

// The review as a conversation: folded into one line until the user wants to read it.
export function ReviewTalk({ threads }: { threads: Thread[] }) {
  const [shown, setShown] = useState(false);
  if (!threads.length) return null;
  const open = threads.filter((t) => t.status === "open").length;
  return (
    <div className="mt-1.5">
      <button onClick={() => setShown(!shown)} aria-expanded={shown} className="text-xs text-text-muted hover:text-text">
        {shown ? "▾" : "▸"} Review: {threads.length} {threads.length === 1 ? "remark" : "remarks"}, {open ? `${open} open` : "all resolved"}
      </button>
      {shown && (
        <div className="mt-2 max-h-[45vh] space-y-2 overflow-y-auto">
          {[...threads].sort((a, b) => Number(a.status === "resolved") - Number(b.status === "resolved") || a.n - b.n).map((t) => (
            <div key={t.n} className="rounded-lg border border-border bg-bg-elevated p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className={t.status === "open" ? "text-status-waiting" : "text-status-running"}>{t.status === "open" ? "Open" : t.byOwner ? "Resolved by you" : "Resolved"}</span>
                <span className="text-text-faint">{t.severity}</span>
                {t.file && <span className="min-w-0 break-all font-mono text-text-muted">{t.file}{t.line ? `:${t.line}` : ""}</span>}
              </div>
              {t.messages.map((m, i) => (
                <div key={i} className={`mt-2 text-sm ${i ? "border-l-2 border-border pl-3" : ""}`}>
                  <span className="text-xs font-medium text-text-muted">
                    {m.by === "reviewer" ? t.agent : m.by === "author" ? "Author" : "You"}
                    {m.verdict && ` · ${VERDICT[m.verdict]}${m.verdict === "fixed" && m.sha ? ` in ${m.sha.slice(0, 7)}` : ""}`}
                  </span>
                  <div className="whitespace-pre-wrap break-words">{m.text}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
