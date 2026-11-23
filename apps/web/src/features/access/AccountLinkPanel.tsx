import { type AccountLinkResponse, formatDateTime } from '@qhse/shared';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';

/**
 * Result of an invitation or a reset: either "e-mail sent", or the link the
 * administrator must hand over, ready to copy. The link is shown once and never stored.
 */
export function AccountLinkPanel({
  result,
  onClose,
}: {
  result: AccountLinkResponse;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const email = result.user.email;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(result.link?.url ?? '');
      setCopy('copied');
    } catch {
      input.current?.select();
      setCopy('failed');
    }
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="mb-4 rounded-card border-2 border-info bg-info-surface p-4 text-info-fg"
    >
      {result.link ? (
        <>
          <h2 id={`${id}-title`} className="text-lg font-semibold">
            {t('users.link.title', { email })}
          </h2>
          <p className="mt-1">
            {t('users.link.body', {
              date: formatDateTime(result.link.expiresAt, {
                locale: getCurrentLocale(),
                timeZone: deviceTimeZone(),
              }),
            })}
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <label htmlFor={`${id}-link`} className="text-sm font-semibold">
                {t('users.link.field')}
              </label>
              <input
                id={`${id}-link`}
                ref={input}
                readOnly
                value={result.link.url}
                onFocus={(event) => event.target.select()}
                className="min-h-touch w-full rounded-control border-2 border-line-strong bg-surface px-3 font-mono text-sm text-fg"
              />
            </div>
            <Button onClick={() => void copyLink()}>{t('users.link.copy')}</Button>
          </div>
          <p role="status" className="mt-2 text-sm empty:hidden">
            {copy === 'copied'
              ? t('users.link.copied')
              : copy === 'failed'
                ? t('users.link.copyFailed')
                : ''}
          </p>
        </>
      ) : (
        <p id={`${id}-title`} role="status" className="font-semibold">
          {t('users.link.emailSent', { email })}
        </p>
      )}
      <Button variant="secondary" className="mt-3" onClick={onClose}>
        {t('users.link.close')}
      </Button>
    </section>
  );
}
