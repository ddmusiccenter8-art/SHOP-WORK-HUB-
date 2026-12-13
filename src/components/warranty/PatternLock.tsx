import React from 'react';
import { useT } from '../../i18n';

/**
 * 3 x 3 dots for writing down a screen pattern: tap the dots in the customer's order.
 * Saved as the dot numbers, e.g. "1-2-3-6-9" (dots numbered 1 to 9, left to right, top to bottom).
 */
export const PatternLock: React.FC<{ value: string; onChange: (v: string) => void; readOnly?: boolean }> = ({ value, onChange, readOnly }) => {
  const t = useT();
  const seq = value ? value.split('-').map(Number).filter((n) => n >= 1 && n <= 9) : [];
  const pos = (n: number) => ({ x: ((n - 1) % 3) * 60 + 30, y: Math.floor((n - 1) / 3) * 60 + 30 });

  const tap = (n: number) => {
    if (readOnly || seq.includes(n)) return;
    onChange([...seq, n].join('-'));
  };

  return (
    <div className="inline-flex flex-col items-center gap-2">
      <svg viewBox="0 0 180 180" className="w-40 h-40 bg-slate-900 rounded-2xl touch-none select-none" role="group" aria-label={t('Screen pattern')}>
        {seq.slice(1).map((n, i) => {
          const a = pos(seq[i]);
          const b = pos(n);
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#34d399" strokeWidth={6} strokeLinecap="round" />;
        })}
        {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => {
          const p = pos(n);
          const order = seq.indexOf(n);
          return (
            <g key={n} onClick={() => tap(n)} style={{ cursor: readOnly ? 'default' : 'pointer' }}>
              <circle cx={p.x} cy={p.y} r={24} fill="transparent" />
              <circle cx={p.x} cy={p.y} r={order >= 0 ? 12 : 8} fill={order >= 0 ? '#34d399' : '#94a3b8'} />
              {order >= 0 && (
                <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f172a">
                  {order + 1}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {!readOnly && (
        <div className="flex items-center gap-2 text-[11px]">
          <span className="font-mono text-slate-600">{value || t('Tap the dots in order')}</span>
          {value && (
            <button type="button" onClick={() => onChange('')} className="px-2 py-0.5 bg-slate-100 rounded-md font-semibold text-slate-700">
              {t('Clear')}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
