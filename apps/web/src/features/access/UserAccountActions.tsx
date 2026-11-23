import type { AccountLinkResponse, UserSummary } from '@qhse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { IdempotencyKeys } from '../../lib/api';
import { issuePasswordReset, resendInvitation, setUserEnabled } from '../account/api';
import { describeAccountError } from '../account/errors';
import { accessKeys } from './api';

interface Props {
  user: UserSummary;
  isSelf: boolean;
  onLink: (result: AccountLinkResponse) => void;
}

/** Account actions offered to someone holding `user:manage`, depending on the account status. */
export function UserAccountActions({ user, isSelf, onLink }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [confirming, setConfirming] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: accessKeys.allUsers });

  const link = useMutation({
    mutationFn: () =>
      user.status === 'INVITED' ? resendInvitation(user.id) : issuePasswordReset(user.id),
    onSuccess: onLink,
  });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      setUserEnabled(
        user.id,
        enabled,
        keys.keyFor([enabled ? 'enable' : 'disable', user.id, user.status]),
      ),
    onSuccess: () => {
      keys.reset();
      setConfirming(false);
      return refresh();
    },
  });
  const busy = link.isPending || toggle.isPending;
  const error = link.error ?? toggle.error;

  return (
    <div className="mt-3 border-t border-line pt-3">
      <div
        role="group"
        aria-label={t('users.actions.label', { email: user.email })}
        className="flex flex-wrap gap-2"
      >
        {user.status === 'INVITED' ? (
          <Button
            variant="secondary"
            loading={link.isPending}
            disabled={busy}
            onClick={() => link.mutate()}
          >
            {t('users.actions.resend')}
          </Button>
        ) : null}
        {user.status === 'ACTIVE' ? (
          <Button
            variant="secondary"
            loading={link.isPending}
            disabled={busy}
            onClick={() => link.mutate()}
          >
            {t('users.actions.reset')}
          </Button>
        ) : null}
        {user.status === 'DISABLED' ? (
          <Button
            variant="secondary"
            loading={toggle.isPending}
            disabled={busy}
            onClick={() => toggle.mutate(true)}
          >
            {t('users.actions.enable')}
          </Button>
        ) : null}
        {user.status !== 'DISABLED' && !isSelf && !confirming ? (
          <Button variant="ghost" disabled={busy} onClick={() => setConfirming(true)}>
            {t('users.actions.disable')}
          </Button>
        ) : null}
      </div>
      {confirming ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-control border-2 border-warning bg-warning-surface p-2 text-warning-fg">
          <p className="px-1">{t('users.actions.disableConfirm', { email: user.email })}</p>
          <Button
            variant="secondary"
            loading={toggle.isPending}
            onClick={() => toggle.mutate(false)}
          >
            {t('users.actions.disableConfirmYes')}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
            {t('users.actions.cancel')}
          </Button>
        </div>
      ) : null}
      <div role="alert" className="mt-2 empty:hidden">
        {error ? (
          <p className="text-sm font-medium text-danger-fg">{describeAccountError(error, t)}</p>
        ) : null}
      </div>
    </div>
  );
}
