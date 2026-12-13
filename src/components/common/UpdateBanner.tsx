import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useT } from '../../i18n';

/**
 * Tells everyone with the app open when a newer version has been put live,
 * so no phone or computer keeps working on an old copy of the app.
 * It compares this copy's own script file name with the one the live index.html points to.
 */
const ownScript = (() => {
  try {
    return new URL(import.meta.url).pathname.split('/').pop() || '';
  } catch {
    return '';
  }
})();

async function liveVersionDiffers(): Promise<boolean> {
  if (!ownScript || !/-[\w-]{6,}\.js$/.test(ownScript)) return false; // only built (hashed) copies are checked
  const res = await fetch(new URL(`./index.html?v=${Date.now()}`, window.location.href).toString(), { cache: 'no-store' });
  if (!res.ok) return false;
  const html = await res.text();
  const scripts: string[] = html.match(/[\w.-]+\.js/g) ?? [];
  return scripts.length > 0 && !scripts.includes(ownScript);
}

export const UpdateBanner: React.FC = () => {
  const t = useT();
  const [hasUpdate, setHasUpdate] = useState(false);

  useEffect(() => {
    let stopped = false;
    const check = () => {
      if (stopped || document.visibilityState === 'hidden') return;
      liveVersionDiffers()
        .then((differs) => !stopped && differs && setHasUpdate(true))
        .catch(() => {
          // Offline or blocked: try again later
        });
    };
    const first = window.setTimeout(check, 20000);
    const every = window.setInterval(check, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      stopped = true;
      window.clearTimeout(first);
      window.clearInterval(every);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  if (!hasUpdate) return null;
  return (
    <div role="status" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[70] w-[min(92vw,520px)] print:hidden">
      <div className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900 text-white shadow-2xl">
        <RefreshCw className="w-5 h-5 shrink-0 text-emerald-400" />
        <div className="text-xs font-semibold flex-1">{t('A new version of the app is ready. Save what you are typing, then reload.')}</div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold shrink-0"
        >
          {t('Reload')}
        </button>
      </div>
    </div>
  );
};
