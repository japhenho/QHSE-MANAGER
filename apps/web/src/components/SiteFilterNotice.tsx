import { useTranslation } from 'react-i18next';
import { Button } from './ui';

/** A list narrowed to one site by its address (from the dashboard), with the way back. */
export function SiteFilterNotice({ onClear }: { onClear: () => void }) {
  const { t } = useTranslation();
  return (
    <p className="mb-4 flex flex-wrap items-center gap-3 text-sm text-fg">
      {t('lists.siteFilter.text')}
      <Button variant="secondary" onClick={onClear}>
        {t('lists.siteFilter.clear')}
      </Button>
    </p>
  );
}
