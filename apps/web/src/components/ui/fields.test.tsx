import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Checkbox } from './Checkbox';
import { SelectField, TextAreaField, TextField } from './Field';

describe('TextField', () => {
  it('names the input by its label and reads the hint with it', () => {
    render(<TextField label="Titre" hint="Visible par tous" />);
    const input = screen.getByRole('textbox', { name: 'Titre' });
    expect(input).toHaveAccessibleDescription('Visible par tous');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('marks an error with aria-invalid and reads the message first', () => {
    render(<TextField label="Titre" hint="2 à 200 caractères" error="Titre trop court" />);
    const input = screen.getByRole('textbox', { name: 'Titre' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Titre trop court 2 à 200 caractères');
  });

  it('shows the required mark from a translated label and sets aria-required', () => {
    render(<TextField label="Titre" required requiredLabel="(obligatoire)" />);
    const input = screen.getByRole('textbox', { name: 'Titre (obligatoire)' });
    expect(input).toHaveAttribute('aria-required', 'true');
    // Native validation bubbles stay off: their text is written by the browser.
    expect(input).not.toHaveAttribute('required');
  });

  it('is reached with Tab and receives typed text', async () => {
    const user = userEvent.setup();
    function Controlled() {
      const [value, setValue] = useState('');
      return <TextField label="Titre" value={value} onChange={(e) => setValue(e.target.value)} />;
    }
    render(<Controlled />);
    await user.tab();
    expect(screen.getByRole('textbox', { name: 'Titre' })).toHaveFocus();
    await user.keyboard('Procédure');
    expect(screen.getByRole('textbox', { name: 'Titre' })).toHaveValue('Procédure');
  });

  it('meets the touch target height', () => {
    render(<TextField label="A" />);
    expect(screen.getByRole('textbox')).toHaveClass('min-h-touch-lg');
    render(<TextField label="B" size="md" />);
    expect(screen.getByRole('textbox', { name: 'B' })).toHaveClass('min-h-touch');
  });
});

describe('SelectField', () => {
  it('is a labelled combobox that changes with the keyboard', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SelectField label="Type" error="Choisissez un type" onChange={onChange}>
        <option value="">—</option>
        <option value="POLICY">Politique</option>
      </SelectField>,
    );
    const select = screen.getByRole('combobox', { name: 'Type' });
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAccessibleDescription('Choisissez un type');
    await user.selectOptions(select, 'POLICY');
    expect(onChange).toHaveBeenCalled();
    expect(select).toHaveValue('POLICY');
  });
});

describe('TextAreaField', () => {
  it('is a labelled multi-line text box', () => {
    render(<TextAreaField label="Note" hint="500 caractères au plus" />);
    const area = screen.getByRole('textbox', { name: 'Note' });
    expect(area.tagName).toBe('TEXTAREA');
    expect(area).toHaveAccessibleDescription('500 caractères au plus');
  });
});

describe('Checkbox', () => {
  it('toggles with a click on its text and with Space', async () => {
    const user = userEvent.setup();
    render(<Checkbox label="Archivés" description="Inclure les éléments archivés" />);
    const box = screen.getByRole('checkbox', { name: 'Archivés' });
    expect(box).toHaveAccessibleDescription('Inclure les éléments archivés');
    await user.click(screen.getByText('Archivés'));
    expect(box).toBeChecked();
    box.focus();
    await user.keyboard(' ');
    expect(box).not.toBeChecked();
  });

  it('makes the whole row the touch target and ignores input when disabled', async () => {
    const user = userEvent.setup();
    render(<Checkbox label="Archivés" disabled />);
    const box = screen.getByRole('checkbox', { name: 'Archivés' });
    expect(box.closest('label')).toHaveClass('min-h-touch');
    await user.click(screen.getByText('Archivés'));
    expect(box).not.toBeChecked();
  });
});
