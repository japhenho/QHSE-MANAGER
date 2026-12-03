import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../../lib/cx';
import { Button } from './Button';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface DialogProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  /** Escape key, or a close button inside the dialog. */
  onClose: () => void;
  /** `alertdialog` for a question that interrupts the user (confirmation). */
  role?: 'dialog' | 'alertdialog';
  /** Element focused on opening; defaults to the first focusable element. */
  initialFocus?: RefObject<HTMLElement | null>;
  children?: ReactNode;
  /** Buttons, last in the dialog. */
  actions?: ReactNode;
}

/**
 * Modal dialog. While it is open the rest of the page is inert (neither clickable nor
 * reachable by keyboard or screen reader), Tab cycles inside it, Escape closes it, and
 * focus returns to the element that opened it.
 */
export function Dialog({
  open,
  title,
  description,
  onClose,
  role = 'dialog',
  initialFocus,
  children,
  actions,
}: DialogProps) {
  if (!open) return null;
  return (
    <OpenDialog {...{ title, description, onClose, role, initialFocus, actions }}>
      {children}
    </OpenDialog>
  );
}

function OpenDialog({
  title,
  description,
  onClose,
  role,
  initialFocus,
  children,
  actions,
}: Omit<DialogProps, 'open'>) {
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  if (hostRef.current === null && typeof document !== 'undefined') {
    hostRef.current = document.createElement('div');
  }
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.appendChild(host);

    // Everything else on the page becomes inert while the dialog is open.
    // `aria-hidden` as well: some assistive technologies still ignore `inert`.
    const others = Array.from(document.body.children).filter(
      (element) => element !== host && !element.hasAttribute('inert'),
    );
    const hiddenBefore = others.map((element) => element.getAttribute('aria-hidden'));
    for (const element of others) {
      element.setAttribute('inert', '');
      element.setAttribute('aria-hidden', 'true');
    }
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const panel = panelRef.current;
    const target = initialFocus?.current ?? panel?.querySelector<HTMLElement>(FOCUSABLE) ?? panel;
    target?.focus();

    return () => {
      others.forEach((element, index) => {
        element.removeAttribute('inert');
        const hidden = hiddenBefore[index];
        if (hidden === null || hidden === undefined) element.removeAttribute('aria-hidden');
        else element.setAttribute('aria-hidden', hidden);
      });
      document.body.style.overflow = overflow;
      host.remove();
      opener?.focus();
    };
    // Set up once per opening: the dialog unmounts when it closes.
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onCloseRef.current();
      return;
    }
    if (event.key !== 'Tab' || !panelRef.current) return;
    const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  if (!hostRef.current) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-page/80 p-0 sm:items-center sm:p-4">
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-description` : undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={cx(
          'flex max-h-dvh w-full max-w-lg flex-col gap-4 overflow-y-auto border-line-strong bg-surface p-5 shadow-drawer',
          'rounded-t-card border-t-2 sm:rounded-card sm:border-2',
        )}
      >
        <h2 id={`${id}-title`} className="text-2xl font-bold text-fg">
          {title}
        </h2>
        {description ? (
          <div id={`${id}-description`} className="text-fg">
            {description}
          </div>
        ) : null}
        {children}
        {actions ? <div className="flex flex-wrap justify-end gap-2">{actions}</div> : null}
      </div>
    </div>,
    hostRef.current,
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** The confirming action is running: its button shows a spinner. */
  loading?: boolean;
}

/**
 * Asks before an action. The cancel button has the focus when it opens: pressing Enter
 * by habit never confirms by accident.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  loading = false,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      role="alertdialog"
      title={title}
      description={description}
      onClose={onCancel}
      initialFocus={cancelRef}
      actions={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
