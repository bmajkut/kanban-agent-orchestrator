import { useState } from "react";
import { Btn, Modal } from "../ui.tsx";

// Dedicated confirmation modal — replaces window.confirm/prompt. Esc cancels, Ctrl/Cmd+Enter confirms.
// `extraActions`: more buttons next to the confirm one (e.g. "Archive anyway" after a refusal).
export function ConfirmDialog({
  title,
  body,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  onConfirm,
  onCancel,
  children,
  extraActions,
}: {
  title: string;
  body?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  children?: React.ReactNode;
  extraActions?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      size="sm"
      onClose={() => !busy && onCancel()}
      onSubmit={confirm}
      footer={
        <>
          <Btn className="ml-auto" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Btn>
          {extraActions}
          <Btn kind={danger ? "destroy" : "primary"} onClick={confirm} disabled={busy} title="Ctrl+Enter">
            {busy ? "…" : confirmLabel}
          </Btn>
        </>
      }
    >
      {body && <div className="text-sm text-text-muted">{body}</div>}
      {children && <div className={body ? "mt-4" : ""}>{children}</div>}
    </Modal>
  );
}
