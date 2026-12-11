import { EQUIPMENT_LABEL_PATTERN } from '@qhse/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useParams } from 'react-router-dom';
import { equipmentPath, ROUTES } from '../../app/navigation';
import {
  buttonClasses,
  DataStates,
  EmptyState,
  LoadingState,
  PageHeader,
} from '../../components/ui';
import { isApiRequestError } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { equipmentKeys, resolveEquipmentLabel } from './api';

/**
 * `/e/:label`: where the QR code of an equipment label leads (lot P4-04). The page sits
 * behind the sign-in (decision D-19 provisional): who scans without a session lands on
 * the sign-in page and comes back here. A label the caller may read opens the equipment;
 * any other (replaced, another site, another organization) answers the same way.
 */
export default function EquipmentLabelPage() {
  const { t } = useTranslation();
  const { label = '' } = useParams();
  const wellFormed = EQUIPMENT_LABEL_PATTERN.test(label);
  usePageTitle(t('equipment.labels.title'));
  const target = useQuery({
    queryKey: equipmentKeys.label(label),
    queryFn: ({ signal }) => resolveEquipmentLabel(label, signal),
    enabled: wellFormed,
  });

  if (target.data) return <Navigate to={equipmentPath(target.data.equipmentId)} replace />;
  const unknown =
    !wellFormed ||
    (isApiRequestError(target.error) &&
      (target.error.status === 404 || target.error.status === 400));
  return (
    <>
      <PageHeader title={t('equipment.labels.title')} />
      {unknown ? (
        <EmptyState
          title={t('equipment.labels.unknownTitle')}
          description={t('equipment.labels.unknownBody')}
          action={
            <Link to={ROUTES.equipment} className={buttonClasses({ variant: 'secondary' })}>
              {t('equipment.back')}
            </Link>
          }
        />
      ) : target.error ? (
        <DataStates
          isPending={false}
          error={target.error}
          isEmpty={false}
          emptyTitle=""
          onRetry={() => void target.refetch()}
        >
          {null}
        </DataStates>
      ) : (
        <LoadingState label={t('equipment.labels.resolving')} />
      )}
    </>
  );
}
