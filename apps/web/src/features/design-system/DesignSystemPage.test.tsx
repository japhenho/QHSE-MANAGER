import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { renderApp } from '../../test/render-app';

const fr = translations.fr.designSystem;
const en = translations.en.designSystem;

describe('design system page (development only)', () => {
  beforeEach(() => {
    // The page sends no request; saving the language to the profile may try, and fails.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in this test')));
  });

  it('shows every component family under its own heading', async () => {
    renderApp('/design-system');
    expect(await screen.findByRole('heading', { level: 1, name: fr.title })).toBeInTheDocument();
    for (const title of Object.values(fr.sections)) {
      expect(screen.getByRole('region', { name: title })).toBeInTheDocument();
    }
    expect(screen.getByRole('table', { name: fr.table.caption })).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: `${fr.fields.title} (obligatoire)` }),
    ).toHaveAttribute('aria-invalid', 'true');
  });

  it('runs the confirmation dialog and the table from the keyboard', async () => {
    const { user } = renderApp('/design-system');
    await user.click(await screen.findByRole('button', { name: fr.dialogs.open }));
    const dialog = screen.getByRole('alertdialog', { name: fr.dialogs.title });
    expect(within(dialog).getByRole('button', { name: fr.dialogs.cancel })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('button', { name: fr.dialogs.open })).toHaveFocus();
    expect(screen.getByText(fr.dialogs.cancelled)).toBeInTheDocument();

    const table = screen.getByRole('region', { name: fr.sections.table });
    await user.type(within(table).getByRole('searchbox'), 'zzz{Enter}');
    expect(within(table).getByText(fr.table.emptyTitle)).toBeInTheDocument();
  });

  it('switches to English with the rest of the application', async () => {
    const { user } = renderApp('/design-system');
    await screen.findByRole('heading', { level: 1, name: fr.title });
    await user.click(
      within(screen.getAllByRole('group', { name: 'Langue' })[0]!).getByRole('button', {
        name: /EN/i,
      }),
    );
    expect(await screen.findByRole('heading', { level: 1, name: en.title })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: en.table.caption })).toBeInTheDocument();
  });
});
