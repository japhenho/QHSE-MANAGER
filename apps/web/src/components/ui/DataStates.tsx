import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { describeError as describeAnyError } from '../../lib/errors';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { LoadingState } from './Spinner';

export interface DataStatesProps {
  isPending: boolean;
  error: unknown;
  isEmpty: boolean;
  emptyTitle: string;
  emptyDescription?: string;
  /** Empty-state action, e.g. a "create" link. */
  emptyAction?: ReactNode;
  onRetry: () => void;
  /** Translates the error of the module; defaults to the generic text of its stable code. */
  describeError?: (error: unknown, t: TFunction) => string;
  children: ReactNode;
}

/** The three states every list or panel handles before showing data: loading, error, empty. */
export function DataStates({
  isPending,
  error,
  isEmpty,
  emptyTitle,
  emptyDescription,
  emptyAction,
  onRetry,
  describeError = describeAnyError,
  children,
}: DataStatesProps) {
  const { t } = useTranslation();
  if (isPending) return <LoadingState label={t('app.loading')} />;
  if (error) {
    return (
      <ErrorState
        title={t('errors.title')}
        description={describeError(error, t)}
        action={<Button onClick={onRetry}>{t('common.retry')}</Button>}
      />
    );
  }
  if (isEmpty) {
    return <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />;
  }
  return <>{children}</>;
}
