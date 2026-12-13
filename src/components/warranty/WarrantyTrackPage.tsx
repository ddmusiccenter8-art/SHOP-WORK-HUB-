import React, { useEffect, useState } from 'react';
import { ShieldCheck, Phone } from 'lucide-react';
import { db, doc, getDoc } from '../../services/firebase';
import { LANGUAGES, setLang, useLang, useT } from '../../i18n';
import { STEPS, TRACKING, stepIndex } from './warrantyModel';

interface Tracking {
  claimNo: string;
  model: string;
  imeiEnd: string;
  customerFirstName: string;
  shopName: string;
  shopPhone: string;
  status: string;
  history: Array<{ step: string; at: number; note?: string }>;
  createdAt: number;
  expectedBy: string;
  inWarranty: boolean;
  warrantyUntil: string;
}

/** The page a customer opens from the WhatsApp link: where their phone is now. No login needed. */
export const WarrantyTrackPage: React.FC<{ token: string }> = ({ token }) => {
  const t = useT();
  const lang = useLang();
  const [data, setData] = useState<Tracking | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'error'>('loading');

  useEffect(() => {
    getDoc(doc(db, TRACKING, token))
      .then((snap) => {
        if (!snap.exists()) return setState('missing');
        setData(snap.data() as Tracking);
        setState('ok');
      })
      .catch(() => setState('error'));
  }, [token]);

  const idx = data ? stepIndex(data.status) : 0;
  const when = (ms?: number) => (ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="max-w-md mx-auto space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900">{t('Repair tracking')}</div>
              <div className="text-[11px] text-slate-500">Methmi Mobile (Pvt) Ltd</div>
            </div>
          </div>
          <div className="flex gap-1">
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                type="button"
                onClick={() => setLang(l.code)}
                aria-pressed={lang === l.code}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold ${lang === l.code ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200'}`}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>

        {state === 'loading' && <div className="bg-white rounded-3xl p-8 text-center text-sm text-slate-500">{t('Loading...')}</div>}
        {state === 'missing' && (
          <div className="bg-white rounded-3xl p-8 text-center text-sm text-slate-600">{t('This tracking link was not found. Please ask the shop for a new link.')}</div>
        )}
        {state === 'error' && (
          <div className="bg-white rounded-3xl p-8 text-center text-sm text-slate-600">
            {t('The repair status could not be loaded right now. Please try again later or call the shop.')}
          </div>
        )}

        {state === 'ok' && data && (
          <>
            <div className="bg-white rounded-3xl p-5 shadow-sm space-y-1">
              <div className="text-xs text-slate-500">{t('Claim {0}', data.claimNo)}</div>
              <div className="text-lg font-bold text-slate-900">{data.model}</div>
              <div className="text-xs text-slate-500 font-mono">IMEI •••• {data.imeiEnd}</div>
              <div className="pt-2 text-sm">
                <span className="text-slate-500">{t('Status now')}: </span>
                <span className="font-bold text-emerald-700">{t(STEPS[idx]?.label || '')}</span>
              </div>
              {data.status !== 'delivered' && data.expectedBy && (
                <div className="text-xs text-slate-600">{t('Expected by {0}', data.expectedBy)}</div>
              )}
              <div className={`text-xs font-semibold ${data.inWarranty ? 'text-emerald-700' : 'text-red-700'}`}>
                {data.inWarranty ? t('In warranty until {0}', data.warrantyUntil) : t('Out of warranty')}
              </div>
            </div>

            <ol className="bg-white rounded-3xl p-5 shadow-sm space-y-0">
              {STEPS.map((s, i) => {
                const h = data.history.find((x) => x.step === s.id);
                const done = i <= idx;
                return (
                  <li key={s.id} className="flex gap-3">
                    <div className="flex flex-col items-center">
                      <div className={`w-4 h-4 rounded-full border-2 ${done ? 'bg-emerald-500 border-emerald-500' : 'bg-white border-slate-300'}`} />
                      {i < STEPS.length - 1 && <div className={`w-0.5 flex-1 min-h-[28px] ${i < idx ? 'bg-emerald-500' : 'bg-slate-200'}`} />}
                    </div>
                    <div className="pb-4 -mt-0.5">
                      <div className={`text-sm ${i === idx ? 'font-bold text-slate-900' : done ? 'text-slate-800' : 'text-slate-400'}`}>{t(s.label)}</div>
                      {h && <div className="text-[11px] text-slate-500">{when(h.at)}</div>}
                    </div>
                  </li>
                );
              })}
            </ol>

            <div className="bg-white rounded-3xl p-5 shadow-sm text-sm space-y-1">
              <div className="font-bold text-slate-900">{data.shopName}</div>
              {data.shopPhone && (
                <a href={`tel:${data.shopPhone.split(',')[0].replace(/\s/g, '')}`} className="inline-flex items-center gap-1.5 text-blue-700 font-semibold">
                  <Phone className="w-4 h-4" /> {data.shopPhone}
                </a>
              )}
              <p className="text-[11px] text-slate-500 pt-1">{t('Service is completed within 14 government working days. Physical, liquid and display damage are not covered by the warranty.')}</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
