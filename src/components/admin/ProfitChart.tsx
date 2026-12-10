import React, { useState } from 'react';
import { useT } from '../../i18n';
import { formatLKR } from '../../utils';

export interface ProfitBar {
  /** YYYY-MM-DD, or YYYY-MM when grouped by month */
  key: string;
  profit: number;
  sales: number;
}

const shortLabel = (key: string) => (key.length === 7 ? key : key.slice(5));

/** Net profit per day (or month). Bars below the line are losses. */
export const ProfitChart: React.FC<{ bars: ProfitBar[] }> = ({ bars }) => {
  const t = useT();
  const [active, setActive] = useState<number | null>(null);
  if (bars.length === 0) {
    return <div className="py-12 text-center text-sm text-slate-400">{t('No sales in this period.')}</div>;
  }

  const max = Math.max(...bars.map((b) => b.profit), 0);
  const min = Math.min(...bars.map((b) => b.profit), 0);
  const span = max - min || 1;
  const baseline = (max / span) * 100;
  const best = bars.reduce((bi, b, i) => (b.profit > bars[bi].profit ? i : bi), 0);
  const labelEvery = Math.ceil(bars.length / 8);
  const shown = active !== null && active < bars.length ? bars[active] : null;

  return (
    <div>
      <div className="h-10 text-xs text-slate-500" aria-live="polite">
        {shown ? (
          <>
            <div className="text-sm font-bold text-slate-900">{formatLKR(shown.profit)}</div>
            <div>{t('{0} · {1} sales', shown.key, shown.sales)}</div>
          </>
        ) : (
          <>
            <div className="text-sm font-bold text-slate-900">{formatLKR(bars[best].profit)}</div>
            <div>{t('Best: {0}', bars[best].key)}</div>
          </>
        )}
      </div>
      <div className="relative flex h-56 mt-2" onMouseLeave={() => setActive(null)}>
        <div className="absolute inset-x-0 border-t border-slate-300" style={{ top: `${baseline}%` }} />
        {bars.map((bar, i) => {
          const height = (Math.abs(bar.profit) / span) * 100;
          return (
            <button
              key={bar.key}
              type="button"
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onClick={() => setActive(i)}
              aria-label={`${bar.key}: ${formatLKR(bar.profit)}`}
              className="relative flex-1 min-w-0 focus:outline-none"
            >
              <span
                className={`absolute left-1/2 -translate-x-1/2 w-[calc(100%-2px)] max-w-[24px] ${
                  bar.profit >= 0 ? 'rounded-t' : 'rounded-b'
                }`}
                style={{
                  height: `${height}%`,
                  top: bar.profit >= 0 ? `${baseline - height}%` : `${baseline}%`,
                  backgroundColor: '#257de0',
                  opacity: active === null || active === i ? 1 : 0.45,
                }}
              />
            </button>
          );
        })}
      </div>
      <div className="flex mt-1.5 text-[10px] text-slate-500">
        {bars.map((bar, i) => (
          <span key={bar.key} className="flex-1 min-w-0 flex justify-center whitespace-nowrap">
            {i % labelEvery === 0 ? shortLabel(bar.key) : ''}
          </span>
        ))}
      </div>
    </div>
  );
};
