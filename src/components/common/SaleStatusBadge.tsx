import React from 'react';
import type { SaleSubmission } from '../../types';
import { useT } from '../../i18n';

/** Where a branch sale stands, worded the same for Head Office and the shop. */
export const SaleStatusBadge: React.FC<{ sale: SaleSubmission }> = ({ sale }) => {
  const t = useT();
  const [label, tone] =
    sale.workflowStage === 'payment_sent'
      ? [t('Payment sent'), 'bg-blue-100 text-blue-800']
      : sale.status === 'paid'
      ? [t('Completed'), 'bg-emerald-100 text-emerald-800']
      : sale.status === 'correction_requested'
      ? [t('Needs correction'), 'bg-rose-100 text-rose-800']
      : sale.status === 'rejected'
      ? [t('Cancelled'), 'bg-slate-200 text-slate-700']
      : [t('Pending'), 'bg-amber-100 text-amber-800'];
  return <span className={`inline-block px-2.5 py-1 rounded-full text-[11px] font-bold ${tone}`}>{label}</span>;
};
