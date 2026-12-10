import React from 'react';
import type { LucideIcon } from 'lucide-react';

interface StatCardProps {
  icon: LucideIcon;
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: 'neutral' | 'good' | 'warning' | 'bad' | 'info';
}

const TONES = {
  neutral: 'bg-slate-100 text-slate-600',
  good: 'bg-emerald-100 text-emerald-700',
  warning: 'bg-amber-100 text-amber-700',
  bad: 'bg-rose-100 text-rose-700',
  info: 'bg-blue-100 text-blue-700',
};

export const StatCard: React.FC<StatCardProps> = ({ icon: Icon, label, value, note, tone = 'neutral' }) => (
  <div className="glass-panel p-4 rounded-2xl flex items-start gap-3 min-w-0">
    <div className={`w-10 h-10 rounded-xl hidden sm:flex items-center justify-center shrink-0 ${TONES[tone]}`}>
      <Icon className="w-5 h-5" />
    </div>
    <div className="min-w-0 flex-1">
      <div className="text-xs font-semibold text-slate-500">{label}</div>
      <div className="text-lg font-bold text-slate-900 break-words">{value}</div>
      {note && <div className="text-[11px] text-slate-500 mt-0.5">{note}</div>}
    </div>
  </div>
);
