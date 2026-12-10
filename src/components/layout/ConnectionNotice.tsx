import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useLiveDataErrors } from '../../services/liveData';
import { useT } from '../../i18n';

/** Says so when data is missing, instead of leaving an empty screen that looks like "no sales". */
export const ConnectionNotice: React.FC = () => {
  const t = useT();
  // Optional: cashier/branch logins may not be allowed to read this one, and the built-in list still works
  const errors = useLiveDataErrors().filter((name) => name !== 'pos_finance_companies');
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  if (online && errors.length === 0) return null;
  return (
    <div role="status" className="mb-4 p-3 bg-amber-50 border border-amber-300 rounded-2xl text-xs text-amber-900 flex items-center gap-2 print:hidden">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <span>
        {!online
          ? t('No internet connection. Figures may be out of date and new sales cannot be saved.')
          : t('Some data could not be loaded, so totals here may be incomplete: {0}', errors.join(', '))}
      </span>
    </div>
  );
};
