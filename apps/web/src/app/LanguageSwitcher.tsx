import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getCurrentLocale, LOCALE_NAMES } from '../i18n';
import { LOCALE_REGISTRY } from '../i18n/locales';
import { chooseLocale } from '../lib/auth';
import { cx } from '../lib/cx';

/**
 * One button per language of the registry; a third language appears without any change
 * here. The choice applies at once and is saved on the profile of the signed-in user.
 */
export function LanguageSwitcher() {
  const { t } = useTranslation();
  const current = getCurrentLocale();
  const [saveFailed, setSaveFailed] = useState(false);
  const locales = Object.keys(LOCALE_REGISTRY) as (keyof typeof LOCALE_REGISTRY)[];

  return (
    <div className="relative">
      <div
        role="group"
        aria-label={t('language.label')}
        className="inline-flex overflow-hidden rounded-control border-2 border-line-strong bg-surface"
      >
        {locales.map((locale) => {
          const selected = locale === current;
          return (
            <button
              key={locale}
              type="button"
              lang={locale}
              aria-pressed={selected}
              aria-label={LOCALE_NAMES[locale]}
              title={LOCALE_NAMES[locale]}
              onClick={() => {
                setSaveFailed(false);
                void chooseLocale(locale).then((saved) => setSaveFailed(!saved));
              }}
              className={cx(
                'min-h-touch min-w-touch px-3 text-base font-semibold uppercase -outline-offset-3 transition-colors',
                selected
                  ? 'bg-primary text-on-primary focus-visible:outline-on-primary'
                  : 'bg-surface text-fg hover:bg-surface-sunken',
              )}
            >
              {locale}
            </button>
          );
        })}
      </div>
      <div role="status" className="absolute top-full right-0 z-10 mt-1 w-72 empty:hidden">
        {saveFailed ? (
          <p className="rounded-control border-2 border-warning bg-warning-surface px-3 py-2 text-sm text-warning-fg">
            {t('language.saveFailed')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
