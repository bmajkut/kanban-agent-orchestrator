// One fold of a sidebar's vertical accordion. Header row is always visible with a chevron
// that rotates to show state; content collapses to nothing when closed instead of being
// scrolled off, so every fold stays reachable at a glance. Shared by the project sidebar and
// the task sidebar so both behave and look the same.
export function AccordionSection({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b border-border">
      <button
        onClick={onToggle}
        className="flex w-full items-center gap-1.5 px-4 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-text-faint transition-colors hover:text-text-muted"
      >
        <ChevronIcon open={open} />
        {title}
      </button>
      {open && children}
    </div>
  );
}

function ChevronIcon({ open }: { open?: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`flex-shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
    >
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}
