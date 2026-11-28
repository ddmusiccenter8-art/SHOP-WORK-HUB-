import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, X, Zap, ZoomIn, ZoomOut, ShieldCheck } from 'lucide-react';
import { extractValidImei1, playSound } from '../../utils';

interface CameraScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScanSuccess: (decodedText: string) => void;
  title?: string;
  /** When 'imei1' (default), prioritizes narrow slit focus + 15-digit IMEI 1 filtering so S/N & IMEI 2 are ignored. */
  mode?: 'imei1' | 'any';
}

export const CameraScannerModal: React.FC<CameraScannerModalProps> = ({
  isOpen,
  onClose,
  onScanSuccess,
  title = 'Scan IMEI 1 Barcode',
  mode = 'imei1',
}) => {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const onScanSuccessRef = useRef(onScanSuccess);
  const onCloseRef = useRef(onClose);

  const [strictImeiOnly, setStrictImeiOnly] = useState(mode === 'imei1');
  const strictImeiRef = useRef(strictImeiOnly);

  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [statusText, setStatusText] = useState('Initializing camera...');
  const [ignoredHint, setIgnoredHint] = useState<string | null>(null);

  useEffect(() => {
    onScanSuccessRef.current = onScanSuccess;
  }, [onScanSuccess]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    strictImeiRef.current = strictImeiOnly;
  }, [strictImeiOnly]);

  useEffect(() => {
    setStrictImeiOnly(mode === 'imei1');
  }, [mode, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      if (scannerRef.current) {
        const current = scannerRef.current;
        scannerRef.current = null;
        current.stop().catch(() => {});
      }
      return;
    }

    let cancelled = false;
    setIgnoredHint(null);
    setTorchOn(false);
    setHasTorch(false);
    setZoomLevel(1);
    setStatusText('Starting HD camera...');

    const scannerId = 'barcode-scanner-viewport';
    const html5QrCode = new Html5Qrcode(scannerId, {
      formatsToSupport: [
        Html5QrcodeSupportedFormats.CODE_128,
        Html5QrcodeSupportedFormats.CODE_39,
        Html5QrcodeSupportedFormats.ITF,
        Html5QrcodeSupportedFormats.EAN_13,
        Html5QrcodeSupportedFormats.UPC_A,
        Html5QrcodeSupportedFormats.QR_CODE,
        Html5QrcodeSupportedFormats.DATA_MATRIX,
      ],
      verbose: false,
    });
    scannerRef.current = html5QrCode;

    // Narrow horizontal slit viewfinder helps target strictly IMEI 1 without grabbing IMEI 2 or S/N stacked below
    const config = {
      fps: 20,
      qrbox: (viewW: number, viewH: number) => ({
        width: Math.min(Math.round(viewW * 0.86), 340),
        height: Math.min(Math.max(76, Math.round(viewH * 0.24)), 105),
      }),
      videoConstraints: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      experimentalFeatures: {
        useBarCodeDetectorIfSupported: true,
      },
    };

    const handleDetected = (decodedText: string) => {
      if (cancelled) return;
      const raw = decodedText.trim();

      if (strictImeiRef.current) {
        const validImei1 = extractValidImei1(raw);
        if (!validImei1) {
          setIgnoredHint(`Skipped non-IMEI code "${raw.slice(0, 20)}" — aim laser on 15-digit IMEI 1`);
          return;
        }
        cancelled = true;
        playSound('beep');
        onScanSuccessRef.current(validImei1);
        const cur = scannerRef.current;
        scannerRef.current = null;
        if (cur) {
          cur.stop().catch(() => {}).finally(() => onCloseRef.current());
        } else {
          onCloseRef.current();
        }
        return;
      }

      cancelled = true;
      playSound('beep');
      onScanSuccessRef.current(raw);
      const cur = scannerRef.current;
      scannerRef.current = null;
      if (cur) {
        cur.stop().catch(() => {}).finally(() => onCloseRef.current());
      } else {
        onCloseRef.current();
      }
    };

    const startScanner = async () => {
      try {
        await html5QrCode.start(
          { facingMode: 'environment' },
          config,
          handleDetected,
          () => {}
        );
      } catch {
        // Fallback to any available camera (useful on laptops/desktops with only front webcam)
        await html5QrCode.start(
          { facingMode: 'user' },
          { fps: 18, qrbox: { width: 290, height: 90 } },
          handleDetected,
          () => {}
        );
      }
    };

    startScanner()
      .then(() => {
        if (cancelled) return;
        setStatusText(
          strictImeiRef.current
            ? 'Aim red laser line ONLY across the top IMEI 1 barcode (15 digits)'
            : 'Align barcode within the red laser frame'
        );
        try {
          const trackCaps = (
            html5QrCode as unknown as {
              getRunningTrackCapabilities?: () => MediaTrackCapabilities;
              applyVideoConstraints?: (c: object) => Promise<void>;
            }
          );
          const caps = trackCaps.getRunningTrackCapabilities?.();
          if (caps && 'torch' in caps) setHasTorch(true);
          // Request continuous auto-focus if camera supports it
          trackCaps.applyVideoConstraints?.({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        } catch {
          // Capabilities check optional
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Camera init error:', err);
        setStatusText('Unable to start camera. Check browser camera permissions and try again.');
      });

    return () => {
      cancelled = true;
      if (scannerRef.current) {
        const cur = scannerRef.current;
        scannerRef.current = null;
        cur.stop().catch(() => {});
      }
    };
  }, [isOpen]);

  const toggleTorch = async () => {
    if (!scannerRef.current) return;
    try {
      const nextTorch = !torchOn;
      await (scannerRef.current as unknown as { applyVideoConstraints: (c: object) => Promise<void> }).applyVideoConstraints({
        advanced: [{ torch: nextTorch }],
      });
      setTorchOn(nextTorch);
    } catch (e) {
      console.warn('Torch error:', e);
    }
  };

  const handleZoom = async (delta: number) => {
    if (!scannerRef.current) return;
    try {
      const newZoom = Math.min(Math.max(zoomLevel + delta, 1), 3);
      await (scannerRef.current as unknown as { applyVideoConstraints: (c: object) => Promise<void> }).applyVideoConstraints({
        advanced: [{ zoom: newZoom }],
      });
      setZoomLevel(newZoom);
    } catch (e) {
      console.warn('Zoom error:', e);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <div className="relative w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl text-white">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-800">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Camera className="w-5 h-5 text-red-500" />
            <span>{title}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Viewport */}
        <div className="relative w-full aspect-[4/3] bg-black flex items-center justify-center overflow-hidden">
          <div id="barcode-scanner-viewport" className="w-full h-full" />

          {/* Narrow Slit Laser Guide */}
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <div className="w-[84%] max-w-[330px] h-[88px] border-2 border-red-500 rounded-xl relative shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]">
              <div className="absolute inset-x-2 h-0.5 bg-red-500 animate-pulse top-1/2 -translate-y-1/2 shadow-[0_0_10px_#ef4444]" />
              <span className="absolute -top-5 left-2 text-[10px] font-bold uppercase tracking-wider text-red-400 bg-black/70 px-1.5 py-0.5 rounded">
                {strictImeiOnly ? 'IMEI 1 ONLY (15 DIGITS)' : 'BARCODE TARGET'}
              </span>
            </div>
          </div>
        </div>

        {/* Status & Controls */}
        <div className="p-4 bg-slate-900/95 border-t border-slate-800 space-y-3">
          <p className="text-center text-xs text-slate-300">{statusText}</p>
          {ignoredHint && (
            <p className="text-center text-[11px] text-amber-400 font-medium bg-amber-950/50 border border-amber-800/60 rounded-lg px-2 py-1">
              {ignoredHint}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = !strictImeiOnly;
                setStrictImeiOnly(next);
                setIgnoredHint(null);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                strictImeiOnly
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
              title="Ignore S/N, EAN-13, and non-IMEI codes automatically"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{strictImeiOnly ? 'IMEI 1 Lock: ON' : 'Accept Any Code'}</span>
            </button>

            {hasTorch && (
              <button
                type="button"
                onClick={toggleTorch}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  torchOn ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Zap className="w-4 h-4" />
                <span>{torchOn ? 'Flash On' : 'Flash'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleZoom(0.5)}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-slate-300 transition"
            >
              <ZoomIn className="w-4 h-4" />
              <span>+</span>
            </button>

            <button
              type="button"
              onClick={() => handleZoom(-0.5)}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-slate-300 transition"
            >
              <ZoomOut className="w-4 h-4" />
              <span>-</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
