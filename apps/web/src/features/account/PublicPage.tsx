import type { ReactNode } from 'react';
import { LanguageSwitcher } from '../../app/LanguageSwitcher';
import { ShieldCheckIcon } from '../../components/ui';
import { useTranslation } from 'react-i18next';

/** Frame of the pages reached without a session: sign in, activation, reset. */
export function PublicPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col bg-page">
      <header className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <ShieldCheckIcon className="size-8 shrink-0 text-accent" />
          <p className="truncate font-display text-xl font-bold text-fg">{t('app.name')}</p>
        </div>
        <LanguageSwitcher />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 py-6 sm:items-center sm:py-10">
        <div className="w-full max-w-md rounded-card border border-line bg-surface p-5 shadow-card sm:p-8">
          <h1 className="text-3xl font-bold text-fg">{title}</h1>
          {intro ? <p className="mt-1 text-fg-muted">{intro}</p> : null}
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  );
}

export const FIELD_CLASSES =
  'min-h-touch-lg w-full rounded-control border-2 border-line-strong bg-surface-sunken px-3 text-base text-fg ' +
  'aria-invalid:border-danger';

export function Notice({
  tone,
  children,
}: {
  tone: 'danger' | 'success' | 'info';
  children: ReactNode;
}) {
  const classes = {
    danger: 'border-danger bg-danger-surface text-danger-fg',
    success: 'border-success bg-success-surface text-success-fg',
    info: 'border-info bg-info-surface text-info-fg',
  }[tone];
  return <p className={`rounded-control border-2 px-3 py-2 font-medium ${classes}`}>{children}</p>;
}
