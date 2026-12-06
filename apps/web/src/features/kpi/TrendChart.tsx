import type { KpiDefinitionContent, KpiMonthResult } from '@qhse/shared';
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getCurrentLocale } from '../../i18n';
import { monthLabel, shortMonthLabel } from '../../lib/period';
import { formatKpiValue, NOT_COMPUTABLE_LABELS } from './labels';

const HEIGHT = 132;
const PAD = { top: 12, right: 12, bottom: 24, left: 48 };
const FALLBACK_WIDTH = 320;

/** A round upper bound for the axis: 1, 2 or 5 times a power of ten. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 5, 10].find((step) => step * power >= value) ?? 10) * power;
}

/** Runs of consecutive computed months: a month not computable breaks the line. */
function segments(points: ({ x: number; y: number } | null)[]): { x: number; y: number }[][] {
  const runs: { x: number; y: number }[][] = [];
  let current: { x: number; y: number }[] = [];
  for (const point of points) {
    if (point) current.push(point);
    else if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

/**
 * The monthly trend of an indicator (lot P2-14): one series, one axis starting at zero.
 * A month that is not computable is never drawn as a value: the line breaks and an open
 * mark sits on the axis, explained on hover and focus. Loaded on demand (`React.lazy`);
 * every value is also in the table under the chart.
 */
export default function TrendChart({
  months,
  content,
  label,
}: {
  months: KpiMonthResult[];
  content: Pick<KpiDefinitionContent, 'decimals'>;
  /** The accessible name of the chart. */
  label: string;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const values = months.map((month) => month.value);
  const top = niceMax(Math.max(0, ...values.filter((value): value is number => value !== null)));
  const plotWidth = Math.max(1, width - PAD.left - PAD.right);
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const step = plotWidth / Math.max(1, months.length);
  const xOf = (index: number) => PAD.left + step * (index + 0.5);
  const yOf = (value: number) => PAD.top + plotHeight * (1 - value / top);
  const baseline = yOf(0);
  const points = values.map((value, index) =>
    value === null ? null : { x: xOf(index), y: yOf(value) },
  );
  const labelEvery = months.length > 12 ? 3 : months.length > 6 ? 2 : 1;
  const format = (value: number) => formatKpiValue(value, content, locale);

  const nearest = (clientX: number, element: SVGSVGElement) => {
    const left = element.getBoundingClientRect().left;
    const index = Math.floor((clientX - left - PAD.left) / step);
    return Math.min(months.length - 1, Math.max(0, index));
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) =>
    setActive(nearest(event.clientX, event.currentTarget));
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const delta = event.key === 'ArrowLeft' ? -1 : 1;
    setActive((before) =>
      Math.min(
        months.length - 1,
        Math.max(0, (before ?? (delta > 0 ? -1 : months.length)) + delta),
      ),
    );
  };

  const shown = active === null ? undefined : months[active];
  return (
    <div ref={box} className="relative">
      <svg
        role="img"
        aria-label={label}
        tabIndex={0}
        width={width}
        height={HEIGHT}
        className="block max-w-full touch-pan-y rounded-control"
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
        onFocus={() => setActive((before) => before ?? months.length - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
      >
        {[0, top / 2, top].map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={yOf(tick)}
              y2={yOf(tick)}
              stroke="var(--color-line)"
              strokeWidth={1}
            />
            <text
              x={PAD.left - 6}
              y={yOf(tick)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-fg-muted text-xs tabular-nums"
            >
              {format(tick)}
            </text>
          </g>
        ))}
        {months.map((month, index) =>
          index % labelEvery === (months.length - 1) % labelEvery ? (
            <text
              key={month.period}
              x={xOf(index)}
              y={HEIGHT - 6}
              textAnchor="middle"
              className="fill-fg-muted text-xs"
            >
              {shortMonthLabel(month.period, locale)}
            </text>
          ) : null,
        )}
        {shown ? (
          <line
            x1={xOf(active ?? 0)}
            x2={xOf(active ?? 0)}
            y1={PAD.top}
            y2={baseline}
            stroke="var(--color-line-strong)"
            strokeWidth={1}
          />
        ) : null}
        {segments(points)
          // A lone month is its dot; a line joins two computed months in a row only.
          .filter((run) => run.length > 1)
          .map((run) => (
            <polyline
              key={`${String(run[0]?.x)}-${String(run.length)}`}
              points={run.map((point) => `${String(point.x)},${String(point.y)}`).join(' ')}
              fill="none"
              stroke="var(--color-primary)"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
        {points.map((point, index) =>
          point ? (
            <circle
              key={months[index]?.period}
              cx={point.x}
              cy={point.y}
              r={index === active ? 5 : 4}
              fill="var(--color-primary)"
              stroke="var(--color-surface)"
              strokeWidth={2}
            />
          ) : (
            <circle
              key={months[index]?.period}
              data-testid="not-computable-mark"
              cx={xOf(index)}
              cy={baseline}
              r={4}
              fill="var(--color-surface)"
              stroke="var(--color-line-strong)"
              strokeWidth={2}
            />
          ),
        )}
      </svg>
      {shown && active !== null ? (
        <div
          role="status"
          className="pointer-events-none absolute top-0 z-10 max-w-56 -translate-x-1/2 rounded-control border border-line bg-surface-sunken px-3 py-2 text-sm shadow-card"
          style={{ left: Math.min(Math.max(xOf(active), 72), width - 72) }}
        >
          {shown.value === null ? (
            <p className="font-semibold text-fg">{t('kpi.notComputable.label')}</p>
          ) : (
            <p className="font-semibold text-fg">{format(shown.value)}</p>
          )}
          <p className="text-fg-muted">{monthLabel(shown.period, locale)}</p>
          {shown.reason ? (
            <p className="text-fg-muted">{t(NOT_COMPUTABLE_LABELS[shown.reason])}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
