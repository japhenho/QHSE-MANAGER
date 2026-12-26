import { StyleSheet, View } from 'react-native';
import { useI18n } from '../i18n/i18n';
import { Body, Heading, theme } from '../ui/components';

/** Shown instead of any other screen when the data cannot be protected or opened. */
export function BlockedScreen({ reason }: { reason: 'encryption' | 'unreadable' }) {
  const { text } = useI18n();
  return (
    <View style={styles.container} accessible accessibilityRole="alert">
      <Heading>{text.blocked.title}</Heading>
      <Body>{text.blocked[reason]}</Body>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: theme.space * 2 },
});
