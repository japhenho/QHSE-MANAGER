import type { Locale } from '@qhse/shared';
import { render } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { I18nProvider } from '../i18n/i18n';

/** Renders a screen in a language. */
export function renderIn(element: ReactElement, locale: Locale = 'fr') {
  return render(<I18nProvider locale={locale}>{element}</I18nProvider>);
}
