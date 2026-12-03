import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

export type SortOrder = 'asc' | 'desc';

export interface DataTableColumn<Row, Key extends string = string> {
  key: Key;
  header: string;
  cell: (row: Row) => ReactNode;
  /** The column can be sorted: its header becomes a button. */
  sortable?: boolean;
  className?: string;
}

export interface DataTableProps<Row, Key extends string = string> {
  /** Names the table for screen readers (visually hidden). */
  caption: string;
  columns: readonly DataTableColumn<Row, Key>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  sort?: { key: Key; order: SortOrder };
  /** Called with the column to sort by; the caller decides the order (usually toggling it). */
  onSortChange?: (key: Key) => void;
  /** Accessible name of a sort button, e.g. "Sort by Name". Defaults to the header. */
  sortLabel?: (header: string) => string;
  /** Below this width the table scrolls inside its frame instead of the page. */
  minWidth?: `${number}rem`;
  className?: string;
}

/**
 * A table of records. Sorting is done by the caller (usually on the server); the active
 * column is announced with `aria-sort`, and the arrow is decorative. On a narrow screen
 * the table scrolls horizontally inside its own frame: the page itself never does.
 */
export function DataTable<Row, Key extends string = string>({
  caption,
  columns,
  rows,
  rowKey,
  sort,
  onSortChange,
  sortLabel,
  minWidth = '36rem',
  className,
}: DataTableProps<Row, Key>) {
  return (
    <div className={cx('overflow-x-auto rounded-card border border-line bg-surface', className)}>
      <table className="w-full text-left" style={{ minWidth }}>
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-line text-sm tracking-wide text-fg-muted uppercase">
          <tr>
            {columns.map((column) => {
              if (!column.sortable || !onSortChange) {
                return (
                  <th key={column.key} scope="col" className="px-4 py-3 font-semibold">
                    {column.header}
                  </th>
                );
              }
              const active = sort?.key === column.key;
              const order = active ? sort.order : undefined;
              return (
                <th
                  key={column.key}
                  scope="col"
                  className="px-2 py-1 font-semibold"
                  aria-sort={
                    order === 'asc' ? 'ascending' : order === 'desc' ? 'descending' : 'none'
                  }
                >
                  <button
                    type="button"
                    onClick={() => onSortChange(column.key)}
                    aria-label={sortLabel ? sortLabel(column.header) : undefined}
                    className="inline-flex min-h-touch items-center gap-1 rounded-control px-2 font-semibold tracking-wide uppercase hover:bg-surface-sunken"
                  >
                    {column.header}
                    <span aria-hidden="true">
                      {order === 'asc' ? '▲' : order === 'desc' ? '▼' : '↕'}
                    </span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className="border-b border-line last:border-b-0">
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={cx('px-4 py-2 align-middle text-fg', column.className)}
                >
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
