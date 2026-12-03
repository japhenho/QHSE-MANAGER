import { useTranslation } from 'react-i18next';

/** "Company — whole company" or "Company — Site": where a document applies. */
export function PlaceLabel({
  companyName,
  siteName,
}: {
  companyName: string;
  siteName?: string | null;
}) {
  const { t } = useTranslation();
  return (
    <>
      {siteName
        ? t('documents.place.site', { company: companyName, site: siteName })
        : t('documents.place.companyWide', { company: companyName })}
    </>
  );
}
