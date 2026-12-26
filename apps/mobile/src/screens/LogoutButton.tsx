import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { fill } from '../i18n/messages';
import { useI18n } from '../i18n/i18n';
import { Body, Button, Card, theme } from '../ui/components';

export interface LogoutButtonProps {
  /** Entries of the queue not yet accepted by the server. */
  pendingCount: () => Promise<number>;
  onLogout: () => Promise<void>;
}

/**
 * Signing out never loses an entry silently: with entries still on the device, the
 * person reads how many and that they stay, encrypted, for the same account.
 */
export function LogoutButton({ pendingCount, onLogout }: LogoutButtonProps) {
  const { text } = useI18n();
  const [pending, setPending] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const leave = async () => {
    setBusy(true);
    try {
      await onLogout();
    } finally {
      setBusy(false);
    }
  };
  const ask = async () => {
    setBusy(true);
    const count = await pendingCount();
    setBusy(false);
    if (count === 0) await leave();
    else setPending(count);
  };

  if (pending === null) {
    return (
      <Button label={text.home.logout} variant="secondary" busy={busy} onPress={() => void ask()} />
    );
  }
  return (
    <Card title={text.logout.title}>
      <View accessible accessibilityRole="alert">
        <Body>{fill(text.logout.pending, { count: pending })}</Body>
      </View>
      <View style={styles.actions}>
        <Button
          label={text.logout.cancel}
          variant="secondary"
          disabled={busy}
          onPress={() => setPending(null)}
        />
        <Button
          label={text.logout.confirm}
          variant="danger"
          busy={busy}
          onPress={() => void leave()}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: theme.space, flexWrap: 'wrap' },
});
