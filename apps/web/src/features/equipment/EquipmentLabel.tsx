import { EQUIPMENT_REASON_MAX_LENGTH, equipmentLabelPath, type EquipmentView } from '@qhse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PdfButton } from '../../components/PdfButton';
import { Button, Card, Dialog, Notice, TextAreaField } from '../../components/ui';
import { IdempotencyKeys } from '../../lib/api';
import { equipmentKeys, regenerateEquipmentLabel } from './api';
import { describeEquipmentError } from './errors';

/** The sheet of labels of some equipment, its history read again after printing. */
export function LabelSheetButton({
  ids,
  button,
  label,
}: {
  ids: readonly string[];
  button: string;
  label: string;
}) {
  return (
    <PdfButton
      path="/equipment-labels/sheet"
      historyKey={equipmentKeys.all}
      document={{
        path: '/equipment-labels/sheet',
        query: { ids: ids.join(',') },
        button,
        label,
      }}
    />
  );
}

/**
 * The QR label of a piece of equipment (lot P4-04): where it leads, its printing and,
 * for who manages the equipment, its replacement with a reason.
 */
export function EquipmentLabelCard({ equipment }: { equipment: EquipmentView }) {
  const { t } = useTranslation();
  const [replacing, setReplacing] = useState(false);
  const [replaced, setReplaced] = useState(false);
  const frozen = equipment.status === 'DECOMMISSIONED';
  return (
    <Card
      title={t('equipment.labels.title')}
      aside={
        <LabelSheetButton
          ids={[equipment.id]}
          button={t('equipment.labels.print')}
          label={t('equipment.labels.printLabel')}
        />
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-fg-muted">{t('equipment.labels.description')}</p>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-fg-muted">
            {t('equipment.labels.address')}
          </span>
          <code className="break-all text-fg">
            {`${window.location.origin}${equipmentLabelPath(equipment.label)}`}
          </code>
        </div>
        <div role="status" aria-live="polite">
          {replaced ? <Notice tone="success">{t('equipment.labels.regenerated')}</Notice> : null}
        </div>
        {equipment.canManage && frozen ? (
          <p className="text-sm text-fg-muted">{t('equipment.labels.frozen')}</p>
        ) : null}
        {equipment.canManage && !frozen ? (
          <div>
            <Button variant="secondary" onClick={() => setReplacing(true)}>
              {t('equipment.labels.regenerate')}
            </Button>
          </div>
        ) : null}
      </div>
      {replacing ? (
        <RegenerateDialog
          equipment={equipment}
          onClose={() => setReplacing(false)}
          onDone={() => {
            setReplacing(false);
            setReplaced(true);
          }}
        />
      ) : null}
    </Card>
  );
}

function RegenerateDialog({
  equipment,
  onClose,
  onDone,
}: {
  equipment: EquipmentView;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = { version: equipment.version, reason: reason.trim() };
      return regenerateEquipmentLabel(
        equipment.id,
        body,
        keys.keyFor(['label', equipment.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      queryClient.setQueryData(equipmentKeys.detail(result.id), result);
      void queryClient.invalidateQueries({ queryKey: equipmentKeys.history(result.id) });
      onDone();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () =>
      void queryClient.invalidateQueries({ queryKey: equipmentKeys.detail(equipment.id) }),
  });
  return (
    <Dialog
      open
      title={t('equipment.labels.regenerateTitle', { number: equipment.number })}
      description={t('equipment.labels.regenerateDescription')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('equipment.cancel')}
          </Button>
          <Button
            loading={apply.isPending}
            onClick={() => {
              if (!reason.trim()) {
                setShowErrors(true);
                return;
              }
              apply.mutate();
            }}
          >
            {t('equipment.labels.regenerateConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextAreaField
          label={t('equipment.actions.reason')}
          value={reason}
          rows={3}
          maxLength={EQUIPMENT_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('equipment.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <div role="alert">
          {apply.error ? (
            <Notice tone="danger">{describeEquipmentError(apply.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
