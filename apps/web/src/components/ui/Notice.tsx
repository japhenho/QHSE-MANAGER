import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  InfoIcon,
  XCircleIcon,
  type IconComponent,
} from './icons';

export type NoticeTone = 'danger' | 'success' | 'info' | 'warning';

const TONES: Record<NoticeTone, string> = {
  danger: 'border-danger bg-danger-surface text-danger-fg',
  success: 'border-success bg-success-surface text-success-fg',
  info: 'border-info bg-info-surface text-info-fg',
  warning: 'border-warning bg-warning-surface text-warning-fg',
};

/** An icon per tone: the meaning never rests on colour alone. */
const ICONS: Record<NoticeTone, IconComponent> = {
  danger: XCircleIcon,
  success: CheckCircleIcon,
  info: InfoIcon,
  warning: AlertTriangleIcon,
};

/**
 * Inline message about the outcome of an action. It is not announced by itself: place it
 * inside a live region (`role="alert"` or `role="status"`) that is present before the
 * message appears, so that screen readers read it.
 */
export function Notice({
  tone,
  children,
  className,
}: {
  tone: NoticeTone;
  children: ReactNode;
  className?: string;
}) {
  const Icon = ICONS[tone];
  return (
    <p
      className={cx(
        'flex items-start gap-2 rounded-control border-2 px-3 py-2 font-medium',
        TONES[tone],
        className,
      )}
    >
      <Icon className="mt-0.5 size-5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}
