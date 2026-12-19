import { DEVICE_REVOKE_REASON_MAX_LENGTH, type DeviceView } from '@qhse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Notice, TextAreaField } from '../../components/ui';
import { IdempotencyKeys } from '../../lib/api';
import { deviceKeys, revokeDevice } from './api';
import { describeDeviceError } from './errors';

/** Revocation of a device, with its reason: every session of the device ends at once. */
export function RevokeDeviceDialog({
  device,
  own,
  onClose,
}: {
  device: DeviceView;
  own: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const revoke = useMutation({
    mutationFn: () => {
      const body = { version: device.version, reason: reason.trim() };
      return revokeDevice(device.id, body, keys.keyFor(['revoke', device.id, body]), own);
    },
    onSuccess: () => {
      keys.reset();
      void queryClient.invalidateQueries({ queryKey: deviceKeys.all });
      onClose();
    },
    // Another administrator may have acted meanwhile: read the list again.
    onError: () => void queryClient.invalidateQueries({ queryKey: deviceKeys.all }),
  });
  return (
    <Dialog
      open
      role="alertdialog"
      title={t('devices.revoke.title', { label: device.label })}
      description={t('devices.revoke.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={revoke.isPending}>
            {t('devices.revoke.cancel')}
          </Button>
          <Button
            loading={revoke.isPending}
            onClick={() => {
              if (!reason.trim()) {
                setShowErrors(true);
                return;
              }
              revoke.mutate();
            }}
          >
            {t('devices.revoke.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextAreaField
          label={t('devices.revoke.reason')}
          value={reason}
          rows={3}
          maxLength={DEVICE_REVOKE_REASON_MAX_LENGTH}
          disabled={revoke.isPending}
          error={showErrors && !reason.trim() ? t('devices.revoke.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <div role="alert">
          {revoke.error ? (
            <Notice tone="danger">{describeDeviceError(revoke.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
