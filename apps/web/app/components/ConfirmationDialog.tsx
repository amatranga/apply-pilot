'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

type DialogContent = {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  pendingLabel?: string;
  variant?: 'danger' | 'default';
};

type DialogProps = DialogContent & {
  open: boolean;
  busy?: boolean;
  confirmDisabled?: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
};

/** Native modal semantics, with ApplyPilot styling and a single dismissal path. */
export default function ConfirmationDialog({ open, ...props }: DialogProps) {
  return open ? <DialogSurface {...props} /> : null;
}

function DialogSurface({
  title,
  children,
  confirmLabel,
  pendingLabel = 'Working…',
  variant = 'danger',
  busy = false,
  confirmDisabled = false,
  error,
  onCancel,
  onConfirm,
}: Omit<DialogProps, 'open'>) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const beganOnBackdrop = useRef(false);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement;
    if (!dialog.open) dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  function cancel() {
    if (!busy) onCancel();
  }

  // A dialog's backdrop events are retargeted to the dialog itself.
  // Distinguish them from clicks on its padding and ignore drag-out gestures.
  function isBackdrop(event: {
    currentTarget: HTMLDialogElement;
    target: EventTarget;
    clientX: number;
    clientY: number;
  }) {
    const { left, right, top, bottom } =
      event.currentTarget.getBoundingClientRect();
    return (
      event.target === event.currentTarget &&
      (event.clientX < left ||
        event.clientX >= right ||
        event.clientY < top ||
        event.clientY >= bottom)
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className="confirmation-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
      onPointerDown={(event) => {
        beganOnBackdrop.current =
          event.isPrimary && event.button === 0 && isBackdrop(event);
      }}
      onPointerUp={(event) => {
        if (!isBackdrop(event)) beganOnBackdrop.current = false;
      }}
      onPointerCancel={() => {
        beganOnBackdrop.current = false;
      }}
      onClick={(event) => {
        const outside = beganOnBackdrop.current && isBackdrop(event);
        beganOnBackdrop.current = false;
        if (outside) cancel();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      <div id={descriptionId}>{children}</div>
      {error && <p role="alert">{error}</p>}
      <div className="actions confirmation-dialog-actions">
        <button ref={cancelRef} type="button" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          className={variant === 'danger' ? 'button-danger' : 'button-primary'}
          disabled={busy || confirmDisabled}
          onClick={() => void onConfirm()}
        >
          {busy ? pendingLabel : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}

/** Drop-in confirmation trigger for actions with their own async lifecycle. */
export function ConfirmButton({
  triggerLabel,
  triggerClassName,
  disabled = false,
  action,
  ...content
}: DialogContent & {
  triggerLabel: string;
  triggerClassName?: string;
  disabled?: boolean;
  action: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  async function confirm() {
    if (inFlight.current || disabled) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={
          triggerClassName ??
          (content.variant === 'default' ? undefined : 'button-outline-danger')
        }
        disabled={disabled || busy}
        aria-haspopup="dialog"
        onClick={() => {
          setError('');
          setOpen(true);
        }}
      >
        {triggerLabel}
      </button>
      <ConfirmationDialog
        {...content}
        open={open}
        busy={busy}
        confirmDisabled={disabled}
        error={error}
        onCancel={() => {
          if (!inFlight.current) setOpen(false);
        }}
        onConfirm={confirm}
      />
    </>
  );
}
