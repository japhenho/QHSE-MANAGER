import { type AccountLinkResponse, inviteUserSchema, type Locale } from '@qhse/shared';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { getCurrentLocale, LOCALE_NAMES } from '../../i18n';
import { LOCALE_REGISTRY } from '../../i18n/locales';
import { inviteUser } from '../account/api';
import { describeAccountError } from '../account/errors';

const FIELD =
  'min-h-touch rounded-control border-2 border-line-strong bg-surface-sunken px-3 text-base text-fg aria-invalid:border-danger';

export function InviteUserForm({
  onInvited,
}: {
  onInvited: (result: AccountLinkResponse) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [email, setEmail] = useState('');
  const [locale, setLocale] = useState<Locale>(getCurrentLocale());
  const [invalid, setInvalid] = useState(false);
  const invite = useMutation({
    mutationFn: inviteUser,
    onSuccess: (result) => {
      setEmail('');
      onInvited(result);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = inviteUserSchema.safeParse({ email, locale });
    setInvalid(!parsed.success);
    if (parsed.success) invite.mutate(parsed.data);
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-labelledby={`${id}-title`}
      className="mb-4 rounded-card border border-line bg-surface p-4"
    >
      <h2 id={`${id}-title`} className="mb-3 text-lg font-semibold text-fg">
        {t('users.invite.title')}
      </h2>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label htmlFor={`${id}-email`} className="text-sm font-semibold text-fg">
            {t('users.invite.email')}
          </label>
          <input
            id={`${id}-email`}
            type="email"
            autoCapitalize="none"
            spellCheck={false}
            className={`${FIELD} w-full`}
            value={email}
            disabled={invite.isPending}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${id}-error` : undefined}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-locale`} className="text-sm font-semibold text-fg">
            {t('users.invite.locale')}
          </label>
          <select
            id={`${id}-locale`}
            className={FIELD}
            value={locale}
            disabled={invite.isPending}
            onChange={(event) => setLocale(event.target.value as Locale)}
          >
            {(Object.keys(LOCALE_REGISTRY) as Locale[]).map((code) => (
              <option key={code} value={code}>
                {LOCALE_NAMES[code]}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" loading={invite.isPending}>
          {invite.isPending ? t('users.invite.submitting') : t('users.invite.submit')}
        </Button>
      </div>
      <div role="alert" className="mt-2 empty:hidden">
        {invalid ? (
          <p id={`${id}-error`} className="text-sm text-danger-fg">
            {t('users.invite.emailError')}
          </p>
        ) : invite.error ? (
          <p className="text-sm font-medium text-danger-fg">
            {describeAccountError(invite.error, t)}
          </p>
        ) : null}
      </div>
    </form>
  );
}
