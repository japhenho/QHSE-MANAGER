import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { ConfirmDialog, Dialog } from './Dialog';

function Harness({ onConfirm = vi.fn() }: { onConfirm?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Archiver</Button>
      <Button>Autre action</Button>
      <ConfirmDialog
        open={open}
        title="Archiver le document ?"
        description="Il restera consultable."
        confirmLabel="Confirmer"
        cancelLabel="Annuler"
        onConfirm={() => {
          onConfirm();
          setOpen(false);
        }}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}

describe('ConfirmDialog', () => {
  it('is a modal alert dialog named by its title and described by its text', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Archiver' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Archiver le document ?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('Il restera consultable.');
  });

  it('focuses cancel, keeps Tab inside and makes the page behind inert', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Archiver' });
    await user.click(opener);
    const cancel = screen.getByRole('button', { name: 'Annuler' });
    const confirm = screen.getByRole('button', { name: 'Confirmer' });
    expect(cancel).toHaveFocus();
    await user.tab();
    expect(confirm).toHaveFocus();
    await user.tab();
    expect(cancel).toHaveFocus();
    await user.tab({ shift: true });
    expect(confirm).toHaveFocus();
    expect(opener.closest('[inert]')).not.toBeNull();
    // Buttons behind the dialog are out of reach for assistive technologies.
    expect(screen.queryByRole('button', { name: 'Autre action' })).toBeNull();
  });

  it('closes with Escape and gives the focus back to the opener', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    const opener = screen.getByRole('button', { name: 'Archiver' });
    await user.click(opener);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(opener).toHaveFocus();
    expect(opener.closest('[inert]')).toBeNull();
  });

  it('confirms with the confirm button', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    await user.click(screen.getByRole('button', { name: 'Archiver' }));
    await user.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('Dialog', () => {
  it('renders nothing while closed', () => {
    render(<Dialog open={false} title="Détails" onClose={vi.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('focuses its first control and keeps focus on itself when it has none', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <Dialog open title="Détails" onClose={vi.fn()} actions={<Button>Fermer</Button>} />,
    );
    expect(screen.getByRole('button', { name: 'Fermer' })).toHaveFocus();
    rerender(<Dialog open={false} title="Détails" onClose={vi.fn()} />);
    rerender(<Dialog open title="Lecture seule" onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Lecture seule' });
    expect(dialog).toHaveFocus();
    await user.tab();
    expect(dialog).toHaveFocus();
  });
});
