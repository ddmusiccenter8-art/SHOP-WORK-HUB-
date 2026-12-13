import React, { useMemo } from 'react';
import { BellRing } from 'lucide-react';
import type { AuthUser } from '../../types';
import { useBranchSales, useCollection, useShops } from '../../services/liveData';
import { useT } from '../../i18n';
import { normalizeMessages, unanswered } from '../warranty/warrantyModel';

/**
 * Shown to shops and cashiers on every page: questions from Head Office about their
 * warranty claims or NIC held files that they have not answered yet.
 */
export const HeadOfficeQuestionsBar: React.FC<{ currentUser: AuthUser; onOpen: (tab: 'warranty' | 'nic') => void }> = ({ currentUser, onOpen }) => {
  const t = useT();
  const shops = useShops();
  const sales = useBranchSales(shops);
  const claims = useCollection('warranty_claims').docs;
  const nic = useCollection('nic_clear').docs;

  const keys = useMemo(() => {
    if (currentUser.role !== 'shop') return ['main'];
    const email = (currentUser.email || '').toLowerCase();
    const shop = shops.find((s) => s.id === currentUser.shopId || s.email.toLowerCase() === email);
    return [shop?.id, shop?.email, shop?.shopName, currentUser.shopId, email].map((k) => String(k || '').toLowerCase().trim()).filter(Boolean);
  }, [shops, currentUser]);

  const mine = (key: unknown) => keys.includes(String(key || 'main').toLowerCase());
  const warrantyCount = claims.filter((d) => mine(d.raw.shopKey) && unanswered(normalizeMessages(d.raw.messages)) > 0).length;
  const nicCount =
    nic.filter((d) => mine(d.raw.shopKey) && unanswered(normalizeMessages(d.raw.messages)) > 0).length +
    (currentUser.role === 'shop'
      ? sales.filter((s) => (keys.includes((s.shopId || '').toLowerCase()) || keys.includes((s.shopName || '').toLowerCase())) && unanswered(normalizeMessages(s.nicMessages)) > 0).length
      : 0);

  if (warrantyCount + nicCount === 0) return null;
  return (
    <div className="bg-red-600 text-white print:hidden" role="status">
      <div className="max-w-7xl mx-auto px-4 py-2 flex flex-wrap items-center gap-2 text-xs font-bold">
        <BellRing className="w-4 h-4" />
        <span>{t('Head Office has questions for you')}</span>
        {warrantyCount > 0 && (
          <button type="button" onClick={() => onOpen('warranty')} className="px-2.5 py-1 bg-white text-red-700 rounded-lg">
            {t('Warranty ({0})', warrantyCount)}
          </button>
        )}
        {nicCount > 0 && (
          <button type="button" onClick={() => onOpen('nic')} className="px-2.5 py-1 bg-white text-red-700 rounded-lg">
            {t('NIC clearance ({0})', nicCount)}
          </button>
        )}
      </div>
    </div>
  );
};
