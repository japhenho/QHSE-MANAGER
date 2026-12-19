import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, fieldClasses, Notice, PageHeader } from '../../components/ui';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { changePassword } from './api';
import { MyDevicesCard } from '../devices/MyDevicesCard';
import { describeAccountError } from './errors';
import { NewPasswordForm } from './NewPasswordForm';

export default function AccountPage() {
  const { t } = useTranslation();
  usePageTitle(t('account.title'));
  const id = useId();
  const [current, setCurrent] = useState('');
  // Rebuilds the form after a change, emptying every field.
  const [generation, setGeneration] = useState(0);
  const change = useMutation({
    mutationFn: (newPassword: string) => changePassword({ currentPassword: current, newPassword }),
    onSuccess: () => {
      setCurrent('');
      setGeneration((value) => value + 1);
    },
  });

  return (
    <>
      <PageHeader title={t('account.title')} description={t('account.description')} />
      <Card title={t('account.password.title')} className="max-w-xl">
        <div className="flex flex-col gap-4">
          <div role="status" className="empty:hidden">
            {change.isSuccess ? (
              <Notice tone="success">{t('account.password.changed')}</Notice>
            ) : null}
          </div>
          <div role="alert" className="empty:hidden">
            {change.error ? (
              <Notice tone="danger">{describeAccountError(change.error, t)}</Notice>
            ) : null}
          </div>
          <NewPasswordForm
            key={generation}
            submitLabel={
              change.isPending ? t('account.password.submitting') : t('account.password.submit')
            }
            busy={change.isPending}
            onSubmit={(password) => change.mutate(password)}
            before={
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-current`} className="font-semibold text-fg">
                  {t('account.password.current')}
                </label>
                <input
                  id={`${id}-current`}
                  type="password"
                  autoComplete="current-password"
                  className={fieldClasses()}
                  value={current}
                  disabled={change.isPending}
                  onChange={(event) => setCurrent(event.target.value)}
                />
              </div>
            }
          />
        </div>
      </Card>
      <div className="mt-6">
        <MyDevicesCard />
      </div>
    </>
  );
}
