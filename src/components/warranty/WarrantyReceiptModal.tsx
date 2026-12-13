import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, MessageCircle, Printer, X } from 'lucide-react';
import { useT } from '../../i18n';
import methmiLogo from '../../assets/methmi-logo.png';
import { makeWarrantyPdf } from './warrantyPdf';
import { trackingUrl, type WarrantyClaim } from './warrantyModel';

/** The warranty claim receipt: preview, Share PDF (WhatsApp), Download PDF and Print. */
export const WarrantyReceiptModal: React.FC<{ claim: WarrantyClaim; onClose: () => void; onSendLink: () => void }> = ({
  claim,
  onClose,
  onSendLink,
}) => {
  const t = useT();
  const [pdf, setPdf] = useState<File | null>(null);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    makeWarrantyPdf(claim, trackingUrl(claim.token), methmiLogo)
      .then(({ blob, image: img }) => {
        if (!alive) return;
        const name = `${claim.claimNo} ${claim.customerName}`.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim();
        setPdf(new File([blob], `${name}.pdf`, { type: 'application/pdf' }));
        setImage(img);
      })
      .catch((err) => alive && setError(String(err)));
    const done = () => document.body.classList.remove('printing-invoice');
    window.addEventListener('afterprint', done);
    return () => {
      alive = false;
      window.removeEventListener('afterprint', done);
      done();
    };
  }, [claim]);

  const canShare = (() => {
    try {
      return !!pdf && typeof navigator.canShare === 'function' && navigator.canShare({ files: [pdf] });
    } catch {
      return false;
    }
  })();

  const download = () => {
    if (!pdf) return;
    const url = URL.createObjectURL(pdf);
    const a = document.createElement('a');
    a.href = url;
    a.download = pdf.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const share = async () => {
    if (!pdf) return;
    try {
      await navigator.share({ files: [pdf], title: pdf.name });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') download();
    }
  };

  const print = () => {
    document.body.classList.add('printing-invoice');
    setTimeout(() => window.print(), 50);
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto p-4 print:static print:bg-white print:p-0 print:overflow-visible" role="dialog" aria-modal="true" aria-label={t('Warranty claim receipt')}>
      <div className="max-w-[830px] mx-auto print:max-w-none">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 print:hidden">
          <div className="text-white text-sm font-semibold">{t('Warranty claim {0}', claim.claimNo)}</div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onSendLink} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5">
              <MessageCircle className="w-4 h-4" /> {t('Send tracking link')}
            </button>
            {canShare && (
              <button type="button" onClick={share} className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5">
                <MessageCircle className="w-4 h-4" /> {t('Share PDF (WhatsApp)')}
              </button>
            )}
            <button type="button" onClick={download} disabled={!pdf} className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50">
              <Download className="w-4 h-4" /> {pdf ? t('Download PDF') : error ? t('PDF not available') : t('Making PDF...')}
            </button>
            <button type="button" onClick={print} disabled={!image} className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50">
              <Printer className="w-4 h-4" /> {t('Print')}
            </button>
            <button type="button" onClick={onClose} aria-label={t('Close')} className="px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1">
              <X className="w-4 h-4" /> {t('Close')}
            </button>
          </div>
        </div>
        {image ? (
          <img id="warranty-receipt" src={image} alt={t('Warranty claim {0}', claim.claimNo)} className="w-full h-auto rounded-xl shadow-xl bg-white print:shadow-none print:rounded-none" />
        ) : (
          <div className="bg-white rounded-xl p-10 text-center text-sm text-slate-500">{error || t('Making PDF...')}</div>
        )}
      </div>
    </div>,
    document.body
  );
};
