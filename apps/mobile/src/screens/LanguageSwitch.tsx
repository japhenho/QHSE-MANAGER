import { type Locale, SUPPORTED_LOCALES } from '@qhse/shared';
import { StyleSheet, View } from 'react-native';
import { useI18n } from '../i18n/i18n';
import { Body, Button, theme } from '../ui/components';

export function LanguageSwitch({ onLocale }: { onLocale: (locale: Locale) => void }) {
  const { locale, text } = useI18n();
  return (
    <View style={styles.row}>
      <Body muted>{text.language.label}</Body>
      {SUPPORTED_LOCALES.map((option) => (
        <Button
          key={option}
          label={text.language[option]}
          variant={option === locale ? 'primary' : 'secondary'}
          disabled={option === locale}
          onPress={() => onLocale(option)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space / 2,
    marginTop: theme.space,
    flexWrap: 'wrap',
  },
});
