import { useState } from "react";
import { Btn, Modal } from "../ui.tsx";

// Dedicated confirmation modal — replaces window.confirm/prompt.
export function ConfirmDialog({
  title,
  body,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  onConfirm,
  onCancel,
  children,
}: {
  title: string;
  body?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  children?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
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
      footer={
        <>
          <Btn className="ml-auto" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Btn>
          <Btn kind={danger ? "destroy" : "primary"} onClick={confirm} disabled={busy}>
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
