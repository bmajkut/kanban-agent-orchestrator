// Wspólne elementy interfejsu.
export function Modal({ title, onClose, children, wide = false }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-6" onClick={onClose}>
      <div
        className={`max-h-full w-full overflow-y-auto rounded-2xl border border-border bg-bg-elevated p-5 shadow-2xl ${wide ? "max-w-4xl" : "max-w-lg"}`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-4 text-base font-semibold tracking-tight">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="mb-3 block">
      <span className="text-xs font-medium text-text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-text-faint">{hint}</span>}
    </label>
  );
}

export const ErrorBox = ({ children }: { children: React.ReactNode }) => (
  <div className="mb-3 whitespace-pre-wrap rounded-lg bg-status-exited/15 px-3 py-2 text-sm text-status-exited">{children}</div>
);

export function Btn({ kind = "ghost", ...p }: { kind?: "ghost" | "primary" | "danger" } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = {
    ghost: "border border-border text-text-muted hover:bg-bg-hover hover:text-text",
    primary: "bg-accent font-medium text-white hover:bg-accent-hover",
    danger: "border border-status-exited/40 text-status-exited hover:bg-status-exited/10",
  }[kind];
  return <button type="button" {...p} className={`rounded-lg px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${look} ${p.className ?? ""}`} />;
}
