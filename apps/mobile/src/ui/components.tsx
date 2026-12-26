import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from 'react-native';

/** Colours and spacing of the application: one place, never copied from screen to screen. */
export const theme = {
  ink: '#1b2430',
  muted: '#5b6775',
  line: '#d5dbe2',
  surface: '#ffffff',
  background: '#f3f5f7',
  primary: '#0b5c8a',
  onPrimary: '#ffffff',
  danger: '#a3261b',
  warning: '#8a5a00',
  space: 12,
  radius: 6,
};

export function Heading({ children }: { children: ReactNode }) {
  return (
    <Text accessibilityRole="header" style={styles.heading}>
      {children}
    </Text>
  );
}

export function Body({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return <Text style={[styles.body, muted ? styles.muted : null]}>{children}</Text>;
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={styles.card}>
      {title ? <Text style={styles.cardTitle}>{title}</Text> : null}
      {children}
    </View>
  );
}

export function Notice({
  tone,
  children,
}: {
  tone: 'error' | 'warning' | 'info';
  children: ReactNode;
}) {
  return (
    <View
      accessible
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      style={[
        styles.notice,
        tone === 'error' ? styles.noticeError : tone === 'warning' ? styles.noticeWarning : null,
      ]}
    >
      <Text style={styles.body}>{children}</Text>
    </View>
  );
}

export function Button({
  label,
  onPress,
  busy,
  disabled,
  variant = 'primary',
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  variant?: 'primary' | 'secondary' | 'danger';
}) {
  const inactive = Boolean(disabled) || Boolean(busy);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy: Boolean(busy) }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary'
          ? styles.buttonPrimary
          : variant === 'danger'
            ? styles.buttonDanger
            : styles.buttonSecondary,
        inactive || pressed ? styles.buttonDimmed : null,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={variant === 'secondary' ? theme.primary : theme.onPrimary} />
      ) : null}
      <Text
        style={[styles.buttonLabel, variant === 'secondary' ? styles.buttonLabelSecondary : null]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function Field({ label, ...input }: { label: string } & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={styles.input}
        placeholderTextColor={theme.muted}
        {...input}
      />
    </View>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <View style={styles.centered}>
      <ActivityIndicator color={theme.primary} size="large" />
      <Body muted>{label}</Body>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { fontSize: 22, fontWeight: '700', color: theme.ink, marginBottom: theme.space },
  body: { fontSize: 16, color: theme.ink, lineHeight: 22 },
  muted: { color: theme.muted },
  card: {
    backgroundColor: theme.surface,
    borderColor: theme.line,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: theme.space,
    marginBottom: theme.space,
    gap: theme.space / 2,
  },
  cardTitle: { fontSize: 17, fontWeight: '700', color: theme.ink },
  notice: {
    borderRadius: theme.radius,
    padding: theme.space,
    marginBottom: theme.space,
    backgroundColor: '#e7f0f6',
  },
  noticeError: { backgroundColor: '#f8e4e2' },
  noticeWarning: { backgroundColor: '#f7ecd6' },
  button: {
    minHeight: 48,
    borderRadius: theme.radius,
    paddingHorizontal: theme.space * 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: theme.space / 2,
  },
  buttonPrimary: { backgroundColor: theme.primary },
  buttonDanger: { backgroundColor: theme.danger },
  buttonSecondary: { backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.primary },
  buttonDimmed: { opacity: 0.6 },
  buttonLabel: { color: theme.onPrimary, fontSize: 16, fontWeight: '600' },
  buttonLabelSecondary: { color: theme.primary },
  field: { marginBottom: theme.space, gap: 4 },
  label: { fontSize: 15, fontWeight: '600', color: theme.ink },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: theme.radius,
    paddingHorizontal: theme.space,
    fontSize: 16,
    color: theme.ink,
    backgroundColor: theme.surface,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space,
    padding: theme.space * 2,
  },
});
