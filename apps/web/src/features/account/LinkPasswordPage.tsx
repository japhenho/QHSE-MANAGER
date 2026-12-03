import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { ROUTES } from '../../app/navigation';
import { buttonClasses, Notice } from '../../components/ui';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { activateAccount, resetPassword } from './api';
import { describeAccountError } from './errors';
import { NewPasswordForm } from './NewPasswordForm';
import { PublicPage } from './PublicPage';

const TOKEN = /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/;

/**
 * Page opened from an activation or reset link. The secret is in the URL fragment
 * (`#…`): browsers never send it to a server, so it appears in no access log.
 */
function LinkPasswordPage({ mode }: { mode: 'activate' | 'reset' }) {
  const { t } = useTranslation();
  usePageTitle(t(`account.${mode}.title`));
  const { hash } = useLocation();
  // Read once: the fragment is removed from the address bar below.
  const [token] = useState(() => decodeURIComponent(hash.replace(/^#/, '')));
  const [cleared] = useState(() => {
    if (hash) window.history.replaceState(window.history.state, '', window.location.pathname);
    return true;
  });
  void cleared;

  const submit = useMutation({
    mutationFn: (password: string) =>
      (mode === 'activate' ? activateAccount : resetPassword)({ token, password }),
  });

  return (
    <PublicPage
      title={t(`account.${mode}.title`)}
      intro={submit.isSuccess ? undefined : t(`account.${mode}.body`)}
    >
      {submit.isSuccess ? (
        <div role="status" className="flex flex-col gap-4">
          <Notice tone="success">{t(`account.${mode}.done`)}</Notice>
          <Link to={ROUTES.login} className={buttonClasses({ size: 'lg', className: 'w-full' })}>
            {t('account.toLogin')}
          </Link>
        </div>
      ) : !TOKEN.test(token) ? (
        <div className="flex flex-col gap-4">
          <Notice tone="danger">{t('account.missingLink')}</Notice>
          <Link to={ROUTES.login} className={buttonClasses({ variant: 'secondary' })}>
            {t('account.backToLogin')}
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div role="alert" className="empty:hidden">
            {submit.error ? (
              <Notice tone="danger">{describeAccountError(submit.error, t)}</Notice>
            ) : null}
          </div>
          <NewPasswordForm
            submitLabel={t(`account.${mode}.submit`)}
            busy={submit.isPending}
            onSubmit={(password) => submit.mutate(password)}
          />
        </div>
      )}
    </PublicPage>
  );
}

export const ActivatePage = () => <LinkPasswordPage mode="activate" />;
export const ResetPasswordPage = () => <LinkPasswordPage mode="reset" />;
