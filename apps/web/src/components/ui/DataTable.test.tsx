import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DataStates } from './DataStates';
import { DataTable, type DataTableColumn, type SortOrder } from './DataTable';
import { Pagination } from './Pagination';
import { SearchBar } from './SearchBar';
import { ApiRequestError } from '../../lib/api';

interface Site {
  id: string;
  name: string;
  code: string;
}

const ROWS: Site[] = [
  { id: '1', name: 'Pointe-Noire', code: 'PNR' },
  { id: '2', name: 'Brazzaville', code: 'BZV' },
];

const COLUMNS: DataTableColumn<Site, 'name' | 'code'>[] = [
  { key: 'code', header: 'Code', cell: (row) => row.code },
  { key: 'name', header: 'Nom', cell: (row) => row.name, sortable: true },
];

function SortableTable() {
  const [sort, setSort] = useState<{ key: 'name' | 'code'; order: SortOrder }>({
    key: 'name',
    order: 'asc',
  });
  const rows = [...ROWS].sort(
    (a, b) => a.name.localeCompare(b.name) * (sort.order === 'asc' ? 1 : -1),
  );
  return (
    <DataTable
      caption="Sites"
      columns={COLUMNS}
      rows={rows}
      rowKey={(row) => row.id}
      sort={sort}
      onSortChange={(key) =>
        setSort({ key, order: sort.key === key && sort.order === 'asc' ? 'desc' : 'asc' })
      }
      sortLabel={(header) => `Trier par ${header}`}
    />
  );
}

describe('DataTable', () => {
  it('is a table named by its caption, with column headers and one row per record', () => {
    render(<SortableTable />);
    const table = screen.getByRole('table', { name: 'Sites' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(2);
    expect(within(table).getAllByRole('row')).toHaveLength(3);
  });

  it('announces the sort with aria-sort and toggles it from the keyboard', async () => {
    const user = userEvent.setup();
    render(<SortableTable />);
    const sortByName = screen.getByRole('button', { name: 'Trier par Nom' });
    const header = sortByName.closest('th');
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    // Only sortable columns are buttons.
    expect(screen.queryByRole('button', { name: /Code/ })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Code' })).not.toHaveAttribute('aria-sort');

    sortByName.focus();
    await user.keyboard('{Enter}');
    expect(header).toHaveAttribute('aria-sort', 'descending');
    const firstRow = screen.getAllByRole('row')[1];
    expect(firstRow).toHaveTextContent('Pointe-Noire');
    await user.keyboard(' ');
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    expect(sortByName).toHaveClass('min-h-touch');
  });
});

describe('DataStates', () => {
  const base = { emptyTitle: 'Aucun site', onRetry: vi.fn() };

  it('shows a loading status, then the error with a retry, then the empty state', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const { rerender } = render(
      <DataStates {...base} isPending error={null} isEmpty={false}>
        <p>Données</p>
      </DataStates>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Chargement');

    rerender(
      <DataStates
        {...base}
        onRetry={onRetry}
        isPending={false}
        error={new ApiRequestError({ kind: 'offline', message: 'offline' })}
        isEmpty={false}
      >
        <p>Données</p>
      </DataStates>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/hors ligne|connexion/i);
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <DataStates {...base} isPending={false} error={null} isEmpty>
        <p>Données</p>
      </DataStates>,
    );
    expect(screen.getByText('Aucun site')).toBeInTheDocument();
    expect(screen.queryByText('Données')).toBeNull();
  });

  it('shows the data otherwise', () => {
    render(
      <DataStates {...base} isPending={false} error={null} isEmpty={false}>
        <p>Données</p>
      </DataStates>,
    );
    expect(screen.getByText('Données')).toBeInTheDocument();
  });
});

describe('SearchBar', () => {
  it('is a search landmark that submits the trimmed text on Enter', async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    render(<SearchBar label="Rechercher" submitLabel="Filtrer" onSearch={onSearch} />);
    expect(screen.getByRole('search')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Rechercher' }), '  forage {Enter}');
    expect(onSearch).toHaveBeenCalledWith('forage');
    await user.click(screen.getByRole('button', { name: 'Filtrer' }));
    expect(onSearch).toHaveBeenCalledTimes(2);
  });
});

describe('Pagination', () => {
  it('is a labelled navigation whose buttons stop at the ends', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Pagination page={1} pageSize={10} total={25} onChange={onChange} />);
    const nav = screen.getByRole('navigation', { name: 'Pagination' });
    expect(nav).toHaveTextContent('Page 1 sur 3');
    expect(within(nav).getByRole('button', { name: 'Précédent' })).toBeDisabled();
    await user.click(within(nav).getByRole('button', { name: 'Suivant' }));
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it('is hidden when everything fits on one page', () => {
    render(<Pagination page={1} pageSize={10} total={3} onChange={vi.fn()} />);
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
