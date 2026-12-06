import type { KpiMonthResult } from '@qhse/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { translations } from '../../i18n/locales';
import TrendChart from './TrendChart';

const k = translations.fr.kpi;
const month = (period: string, value: number | null): KpiMonthResult => ({
  period,
  versionNumber: 1,
  numerator: value === null ? 0 : 1,
  denominator: value === null ? null : 100_000,
  value,
  reason: value === null ? 'hours_missing' : null,
});

describe('trend chart', () => {
  it('joins computed months in a row, breaks at a month not computable, explains it on focus', () => {
    render(
      <TrendChart
        months={[
          month('2026-01', 10),
          month('2026-02', 12.5),
          month('2026-03', null),
          month('2026-04', 20),
          month('2026-05', 4),
        ]}
        content={{ decimals: 2 }}
        label="Tendance"
      />,
    );
    const chart = screen.getByRole('img', { name: 'Tendance' });
    // Two lines (January–February, April–May), four dots, one open mark for March.
    expect(chart.querySelectorAll('polyline')).toHaveLength(2);
    expect(chart.querySelectorAll('circle:not([data-testid])')).toHaveLength(4);
    expect(chart.querySelectorAll('[data-testid="not-computable-mark"]')).toHaveLength(1);
    // The axis starts at zero and ends on a round value above the highest month.
    expect(chart).toHaveTextContent('0,00');
    expect(chart).toHaveTextContent('20,00');

    // From the keyboard: the last month first, then month by month.
    fireEvent.focus(chart);
    expect(screen.getByRole('status')).toHaveTextContent('4,00mai 2026');
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(screen.getByRole('status')).toHaveTextContent(
      `${k.notComputable.label}mars 2026${k.notComputable.hours_missing}`,
    );
    fireEvent.blur(chart);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
