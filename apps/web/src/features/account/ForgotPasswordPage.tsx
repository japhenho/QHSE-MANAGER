import { forgotPasswordSchema } from '@qhse/shared';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../app/navigation';
import { Button, buttonClasses, fieldClasses, Notice } from '../../components/ui';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { forgotPassword } from './api';
import { describeAccountError } from './errors';
import { PublicPage } from './PublicPage';

function rememberedOrganization(): string {
  try {
    return window.localStorage.getItem('qhse.organization') ?? '';
  } catch {
    return '';
  }
}

export default function ForgotPasswordPage() {
  const { t } = useTranslation();
  usePageTitle(t('account.forgot.title'));
  const id = useId();
  const [organization, setOrganization] = useState(rememberedOrganization);
  const [email, setEmail] = useState('');
  const [invalid, setInvalid] = useState(false);
  const submit = useMutation({ mutationFn: forgotPassword });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = forgotPasswordSchema.safeParse({ organization, email });
    setInvalid(!parsed.success);
    if (parsed.success) submit.mutate(parsed.data);
  }

  return (
    <PublicPage
      title={t('account.forgot.title')}
      intro={submit.isSuccess ? undefined : t('account.forgot.body')}
    >
      {submit.isSuccess ? (
        <div role="status" className="flex flex-col gap-4">
          <Notice tone="info">{t('account.forgot.done')}</Notice>
          <Link to={ROUTES.login} className={buttonClasses({ variant: 'secondary' })}>
            {t('account.backToLogin')}
          </Link>
        </div>
      ) : (
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
          <div role="alert" className="empty:hidden">
            {invalid ? <Notice tone="danger">{t('auth.errors.invalidForm')}</Notice> : null}
            {submit.error ? (
              <Notice tone="danger">{describeAccountError(submit.error, t)}</Notice>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-org`} className="font-semibold text-fg">
              {t('auth.organization')}
            </label>
            <input
              id={`${id}-org`}
              className={fieldClasses()}
              autoComplete="organization"
              autoCapitalize="none"
              value={organization}
              onChange={(event) => setOrganization(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-email`} className="font-semibold text-fg">
              {t('auth.email')}
            </label>
            <input
              id={`${id}-email`}
              type="email"
              autoComplete="username"
              autoCapitalize="none"
              className={fieldClasses()}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <Button type="submit" size="lg" loading={submit.isPending} className="w-full">
            {t('account.forgot.submit')}
          </Button>
          <Link
            to={ROUTES.login}
            className="text-center font-semibold text-primary underline underline-offset-4"
          >
            {t('account.backToLogin')}
          </Link>
        </form>
      )}
    </PublicPage>
  );
}
