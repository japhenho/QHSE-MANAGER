import type { Locale } from '@qhse/shared';
import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { ApiFailure } from '../api/http';
import type { Credentials } from '../auth/device-session';
import { useI18n } from '../i18n/i18n';
import { Button, Field, Heading, Notice, theme } from '../ui/components';
import { LanguageSwitch } from './LanguageSwitch';

export interface LoginScreenProps {
  onSubmit: (credentials: Credentials) => Promise<void>;
  onLocale: (locale: Locale) => void;
  /** What the last session used: the person types only the password again. */
  initial?: Partial<Omit<Credentials, 'password'>>;
}

export function LoginScreen({ onSubmit, onLocale, initial }: LoginScreenProps) {
  const i18n = useI18n();
  const { text } = i18n;
  const [values, setValues] = useState<Credentials>({
    serverAddress: initial?.serverAddress ?? '',
    organization: initial?.organization ?? '',
    email: initial?.email ?? '',
    password: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof Credentials) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  const submit = async () => {
    if (Object.values(values).some((value) => value.trim().length === 0)) {
      setError(text.login.missing);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(values);
    } catch (failure) {
      if (failure instanceof ApiFailure) {
        const wrong = failure.failure.kind === 'http' && failure.failure.status === 401;
        setError(wrong ? text.login.invalidCredentials : i18n.failure(failure.failure));
      } else {
        setError(text.failures.unknown);
      }
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Heading>{text.login.title}</Heading>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Field
        label={text.login.server}
        value={values.serverAddress}
        onChangeText={set('serverAddress')}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        inputMode="url"
      />
      <Field
        label={text.login.organization}
        value={values.organization}
        onChangeText={set('organization')}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Field
        label={text.login.email}
        value={values.email}
        onChangeText={set('email')}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        inputMode="email"
      />
      <Field
        label={text.login.password}
        value={values.password}
        onChangeText={set('password')}
        secureTextEntry
        autoComplete="current-password"
      />
      <Button
        label={busy ? text.login.submitting : text.login.submit}
        busy={busy}
        onPress={() => void submit()}
      />
      <LanguageSwitch onLocale={onLocale} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: theme.space * 1.5, gap: theme.space / 2 },
});
