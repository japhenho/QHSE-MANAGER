import { PASSWORD_MIN_LENGTH } from '@qhse/shared';
import { type FormEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { FIELD_CLASSES } from './PublicPage';

interface NewPasswordFormProps {
  submitLabel: string;
  busy: boolean;
  /** Called with the new password once both entries match and are long enough. */
  onSubmit: (password: string) => void;
  /** Extra fields shown before the new password (current password). */
  before?: React.ReactNode;
}

/** New password typed twice, with the policy explained before the user types. */
export function NewPasswordForm({ submitLabel, busy, onSubmit, before }: NewPasswordFormProps) {
  const { t } = useTranslation();
  const id = useId();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [problem, setProblem] = useState<string>();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < PASSWORD_MIN_LENGTH)
      return setProblem(t('account.errors.weak.too_short'));
    if (password !== confirm) return setProblem(t('account.mismatch'));
    setProblem(undefined);
    onSubmit(password);
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-5">
      {before}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-new`} className="font-semibold text-fg">
          {t('account.password.new')}
        </label>
        <input
          id={`${id}-new`}
          type="password"
          autoComplete="new-password"
          className={FIELD_CLASSES}
          value={password}
          disabled={busy}
          aria-invalid={problem !== undefined || undefined}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setPassword(event.target.value)}
        />
        <p id={`${id}-hint`} className="text-sm text-fg-muted">
          {t('account.password.hint')}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-confirm`} className="font-semibold text-fg">
          {t('account.password.confirm')}
        </label>
        <input
          id={`${id}-confirm`}
          type="password"
          autoComplete="new-password"
          className={FIELD_CLASSES}
          value={confirm}
          disabled={busy}
          aria-invalid={problem !== undefined || undefined}
          onChange={(event) => setConfirm(event.target.value)}
        />
      </div>
      <div role="alert" className="empty:hidden">
        {problem ? <p className="font-medium text-danger-fg">{problem}</p> : null}
      </div>
      <Button type="submit" size="lg" loading={busy} className="w-full">
        {submitLabel}
      </Button>
    </form>
  );
}
