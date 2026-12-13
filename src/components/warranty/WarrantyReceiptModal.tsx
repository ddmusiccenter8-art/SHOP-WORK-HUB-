import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, MessageCircle, Printer, X } from 'lucide-react';
import { useT } from '../../i18n';
import methmiLogo from '../../assets/methmi-logo.png';
import { makeWarrantyPdf, type ReceiptCopy, type ReceiptSize } from './warrantyPdf';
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
  // A4 sheet or 80 mm POS slip; the customer's copy, or the service center copy with the screen lock
  const [size, setSize] = useState<ReceiptSize>('a4');
  const [copy, setCopy] = useState<ReceiptCopy>('customer');

  useEffect(() => {
    let alive = true;
    setPdf(null);
    setImage('');
    makeWarrantyPdf(claim, trackingUrl(claim.token), methmiLogo, { size, copy })
      .then(({ blob, image: img }) => {
        if (!alive) return;
        const name = `${claim.claimNo} ${copy === 'service' ? 'service copy' : claim.customerName}${size === 'pos' ? ' POS' : ''}`
          .replace(/[^\p{L}\p{N} ._-]/gu, '')
          .replace(/\s+/g, ' ')
          .trim();
        setPdf(new File([blob], `${name}.pdf`, { type: 'application/pdf' }));
        setImage(img);
      })
      .catch((err) => alive && setError(String(err)));
    const done = () => {
      document.body.classList.remove('printing-invoice');
      document.getElementById('pos-page-size')?.remove();
    };
    window.addEventListener('afterprint', done);
    return () => {
      alive = false;
      window.removeEventListener('afterprint', done);
      done();
    };
  }, [claim, size, copy]);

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
    if (size === 'pos') {
      // Tell the printer the paper is an 80 mm roll
      const style = document.createElement('style');
      style.id = 'pos-page-size';
      style.textContent = '@page { size: 80mm auto; margin: 0; } #warranty-receipt { width: 80mm !important; }';
      document.head.appendChild(style);
    }
    setTimeout(() => window.print(), 50);
  };

  const chip = (active: boolean) =>
    `px-3 py-1.5 rounded-lg text-xs font-bold ${active ? 'bg-white text-slate-900' : 'bg-white/10 text-white hover:bg-white/20'}`;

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
        <div className="flex flex-wrap items-center gap-2 mb-3 print:hidden">
          <div className="flex gap-1 p-1 bg-white/10 rounded-xl" role="group" aria-label={t('Paper size')}>
            <button type="button" aria-pressed={size === 'a4'} onClick={() => setSize('a4')} className={chip(size === 'a4')}>{t('A4 sheet')}</button>
            <button type="button" aria-pressed={size === 'pos'} onClick={() => setSize('pos')} className={chip(size === 'pos')}>{t('POS slip (80 mm)')}</button>
          </div>
          <div className="flex gap-1 p-1 bg-white/10 rounded-xl" role="group" aria-label={t('Which copy')}>
            <button type="button" aria-pressed={copy === 'customer'} onClick={() => setCopy('customer')} className={chip(copy === 'customer')}>{t('Customer copy')}</button>
            <button type="button" aria-pressed={copy === 'service'} onClick={() => setCopy('service')} className={chip(copy === 'service')}>
              {t('Service center copy (with screen lock)')}
            </button>
          </div>
        </div>
        {copy === 'service' && (
          <p className="text-[11px] font-semibold text-amber-200 mb-2 print:hidden">
            {t('This copy shows the screen lock. Send it only with the phone to the service center, never to anyone else.')}
          </p>
        )}
        {image ? (
          <img id="warranty-receipt" src={image} alt={t('Warranty claim {0}', claim.claimNo)} className={`h-auto rounded-xl shadow-xl bg-white print:shadow-none print:rounded-none ${size === 'pos' ? 'w-full max-w-[380px] mx-auto' : 'w-full'}`} />
        ) : (
          <div className="bg-white rounded-xl p-10 text-center text-sm text-slate-500">{error || t('Making PDF...')}</div>
        )}
      </div>
    </div>,
    document.body
  );
};
