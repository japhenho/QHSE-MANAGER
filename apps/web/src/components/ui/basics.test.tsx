import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Badge } from './Badge';
import { Button, buttonClasses } from './Button';
import { Card } from './Card';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { Notice } from './Notice';
import { PageHeader } from './PageHeader';
import { LoadingState, Spinner } from './Spinner';

describe('Button', () => {
  it('activates with Enter and Space, and meets the touch target in both sizes', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Enregistrer</Button>);
    const button = screen.getByRole('button', { name: 'Enregistrer' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass('min-h-touch', 'min-w-touch');
    button.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(buttonClasses({ size: 'lg' })).toContain('min-h-touch-lg');
  });

  it('stays focusable but inert while loading, and says it is busy', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Enregistrer
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Enregistrer' });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
    button.focus();
    expect(button).toHaveFocus();
  });
});

describe('status blocks', () => {
  it('Notice and Badge carry an icon besides their colour', () => {
    const { container } = render(
      <>
        <Notice tone="warning">Attention</Notice>
        <Badge tone="success">Actif</Badge>
      </>,
    );
    expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(2);
  });

  it('ErrorState is announced at once; LoadingState and a labelled Spinner are statuses', () => {
    render(
      <>
        <ErrorState title="Échec" description="Réessayez plus tard" />
        <LoadingState label="Chargement…" />
        <Spinner label="Vérification" />
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('ÉchecRéessayez plus tard');
    const statuses = screen.getAllByRole('status');
    expect(statuses.map((status) => status.textContent)).toEqual(['Chargement…', 'Vérification']);
  });

  it('a Spinner without label is hidden from assistive technologies', () => {
    const { container } = render(<Spinner />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('EmptyState shows its title, text and action', () => {
    render(<EmptyState title="Aucun document" description="Créez le premier" action="Créer" />);
    expect(screen.getByText('Aucun document')).toBeInTheDocument();
    expect(screen.getByText('Créez le premier')).toBeInTheDocument();
    expect(screen.getByText('Créer')).toBeInTheDocument();
  });
});

describe('page structure', () => {
  it('PageHeader owns the h1 and Card is a section named by its title', () => {
    render(
      <>
        <PageHeader title="Documents" description="Procédures" />
        <Card title="Résumé">contenu</Card>
      </>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Documents' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Résumé' })).toBeInTheDocument();
  });
});

/**
 * CC-4: shared components display only text given to them (props or translations).
 * Any letter written between JSX tags, or in an accessible-name attribute, is a failure.
 */
describe('no hard-coded text in shared components', () => {
  const directory = resolve(process.cwd(), 'src/components/ui');
  const files = readdirSync(directory).filter(
    (name) => name.endsWith('.tsx') && !name.endsWith('.test.tsx'),
  );

  it.each(files)('%s', (name) => {
    const source = readFileSync(resolve(directory, name), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    const jsxText = [...source.matchAll(/>\s*([^<>{}()=;]*\p{L}[^<>{}()=;]*?)\s*<\//gu)].map(
      (match) => match[1],
    );
    const literalNames = [
      ...source.matchAll(/(?:aria-label|title|placeholder|alt)="[^"]*\p{L}[^"]*"/gu),
    ].map((match) => match[0]);
    expect([...jsxText, ...literalNames]).toEqual([]);
  });
});
