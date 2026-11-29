import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, X, Zap, ShieldCheck, RefreshCw, Crosshair } from 'lucide-react';
import { extractValidImei1, playSound } from '../../utils';

interface CameraScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScanSuccess: (decodedText: string) => void;
  title?: string;
  mode?: 'imei1' | 'any';
}

interface NativeDetectedBarcode {
  rawValue?: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
}

interface NativeBarcodeDetector {
  detect: (source: ImageBitmapSource) => Promise<NativeDetectedBarcode[]>;
}

export const CameraScannerModal: React.FC<CameraScannerModalProps> = ({
  isOpen,
  onClose,
  onScanSuccess,
  title = 'Scan IMEI 1 Barcode',
  mode = 'imei1',
}) => {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const stopPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const viewportWrapRef = useRef<HTMLDivElement | null>(null);
  const onScanSuccessRef = useRef(onScanSuccess);
  const onCloseRef = useRef(onClose);

  const [strictImeiOnly, setStrictImeiOnly] = useState(mode === 'imei1');
  const strictImeiRef = useRef(strictImeiOnly);

  // Explicit Front ('user') vs Back ('environment') camera mode — defaults to Back ('environment')
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [backLenses, setBackLenses] = useState<Array<{ id: string; label: string }>>([]);
  const [backLensIdx, setBackLensIdx] = useState(0);

  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1.5);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number } | null>(null);
  const [statusText, setStatusText] = useState('Starting camera...');
  const [ignoredHint, setIgnoredHint] = useState<string | null>(null);
  const [tapRingPos, setTapRingPos] = useState<{ x: number; y: number } | null>(null);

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
    if (isOpen) {
      setStrictImeiOnly(mode === 'imei1');
    }
  }, [mode, isOpen]);

  const stopActiveScanner = useCallback(async () => {
    const prevStop = stopPromiseRef.current;
    const cur = scannerRef.current;
    scannerRef.current = null;

    const doStop = (async () => {
      await prevStop.catch(() => {});
      if (cur) {
        try {
          await cur.stop();
        } catch {
          // Ignore if already stopped
        }
        try {
          cur.clear();
        } catch {
          // Ignore clear errors
        }
      }
      // Explicitly stop any leftover media tracks so iOS/Android releases the camera immediately
      const videoEl = viewportWrapRef.current?.querySelector('video');
      const stream = videoEl?.srcObject as MediaStream | null;
      stream?.getTracks?.().forEach((t) => t.stop());
    })();

    stopPromiseRef.current = doStop;
    await doStop;
  }, []);

  const applyCameraConstraints = useCallback(async (constraints: Record<string, unknown>) => {
    const inst = scannerRef.current as unknown as {
      applyVideoConstraints?: (c: object) => Promise<void>;
    } | null;
    if (inst?.applyVideoConstraints) {
      try {
        await inst.applyVideoConstraints(constraints);
      } catch {
        // Optional
      }
    }
    const videoEl = viewportWrapRef.current?.querySelector('video');
    const track = (videoEl?.srcObject as MediaStream | null)?.getVideoTracks?.()[0];
    if (track?.applyConstraints) {
      try {
        await track.applyConstraints(constraints as MediaTrackConstraints);
      } catch {
        // Optional
      }
    }
  }, []);

  const triggerManualRefocus = useCallback(
    async (clientX?: number, clientY?: number) => {
      if (clientX !== undefined && clientY !== undefined && viewportWrapRef.current) {
        const rect = viewportWrapRef.current.getBoundingClientRect();
        setTapRingPos({ x: clientX - rect.left, y: clientY - rect.top });
        setTimeout(() => setTapRingPos(null), 700);
      }
      await applyCameraConstraints({ advanced: [{ focusMode: 'single-shot' }] });
      await applyCameraConstraints({ advanced: [{ focusMode: 'continuous' }] });
    },
    [applyCameraConstraints]
  );

  useEffect(() => {
    if (!isOpen) {
      stopActiveScanner();
      return;
    }

    let cancelled = false;
    let nativeDetectorTimer: number | null = null;
    let refocusInterval: number | null = null;

    setIgnoredHint(null);
    setTorchOn(false);
    setHasTorch(false);
    setZoomRange(null);
    setStatusText(
      facingMode === 'environment'
        ? 'Starting Back Camera (Auto-Focus)...'
        : 'Starting Front Camera (Auto-Focus)...'
    );

    const completeWithCode = (code: string) => {
      if (cancelled) return;
      cancelled = true;
      if (nativeDetectorTimer !== null) window.clearTimeout(nativeDetectorTimer);
      if (refocusInterval !== null) window.clearInterval(refocusInterval);
      playSound('beep');
      onScanSuccessRef.current(code);
      stopActiveScanner().finally(() => onCloseRef.current());
    };

    const handleRawDecoded = (decodedText: string) => {
      if (cancelled) return;
      const raw = decodedText.trim();
      if (strictImeiRef.current) {
        const validImei1 = extractValidImei1(raw, true);
        if (!validImei1) {
          setIgnoredHint(`Ignoring non-IMEI "${raw.slice(0, 18)}" — align box over 15-digit IMEI 1`);
          return;
        }
        completeWithCode(validImei1);
        return;
      }
      completeWithCode(raw);
    };

    const bootCamera = async () => {
      // Wait for any previous camera session to finish releasing hardware BEFORE starting
      await stopActiveScanner();
      if (cancelled) return;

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

      const config = {
        fps: 24,
        qrbox: (viewW: number, viewH: number) => ({
          width: Math.min(Math.round(viewW * 0.88), 380),
          height: Math.min(Math.max(76, Math.round(viewH * 0.24)), 120),
        }),
        experimentalFeatures: {
          useBarCodeDetectorIfSupported: true,
        },
      };

      const startWithFacing = async (targetFacing: 'environment' | 'user') => {
        // If user cycled to a specific rear lens ID, try that specific ID first
        if (targetFacing === 'environment' && backLensIdx > 0 && backLenses[backLensIdx]) {
          await html5QrCode.start(backLenses[backLensIdx].id, config, handleRawDecoded, () => {});
          return;
        }
        try {
          await html5QrCode.start({ facingMode: { exact: targetFacing } }, config, handleRawDecoded, () => {});
        } catch {
          await html5QrCode.start({ facingMode: targetFacing }, config, handleRawDecoded, () => {});
        }
      };

      try {
        await startWithFacing(facingMode);
      } catch {
        // Fallback to opposite camera only if requested camera doesn't exist (e.g. laptop without rear cam)
        const fallbackFacing: 'environment' | 'user' = facingMode === 'environment' ? 'user' : 'environment';
        await startWithFacing(fallbackFacing);
        if (!cancelled) setFacingMode(fallbackFacing);
      }

      if (cancelled) return;

      // Enumerate available rear lenses AFTER permission is granted so labels are readable
      try {
        const cams = await Html5Qrcode.getCameras();
        if (cams && cams.length > 0 && !cancelled) {
          const rears = cams.filter((c) => {
            const lbl = (c.label || '').toLowerCase();
            return lbl.includes('back') || lbl.includes('rear') || lbl.includes('environment');
          });
          setBackLenses(rears.map((c) => ({ id: c.id, label: c.label || 'Rear Lens' })));
        }
      } catch {
        // Optional enumeration
      }

      setStatusText(
        `${facingMode === 'environment' ? 'Back Cam' : 'Front Cam'} Active — Fit IMEI 1 in center box (Tap to refocus)`
      );

      // Configure continuous autofocus, torch & comfortable 1.5x zoom on Back Cam
      const videoEl = viewportWrapRef.current?.querySelector('video');
      const track = (videoEl?.srcObject as MediaStream | null)?.getVideoTracks?.()[0];
      if (track) {
        try {
          const caps = track.getCapabilities?.() as MediaTrackCapabilities & {
            torch?: boolean;
            zoom?: { min: number; max: number };
            focusMode?: string[];
          };
          if (caps?.torch) setHasTorch(true);
          if (caps?.zoom) {
            setZoomRange({ min: caps.zoom.min, max: Math.min(caps.zoom.max, 4) });
            const targetZoom = facingMode === 'environment' ? 1.5 : 1.0;
            const initialZoom = Math.min(Math.max(targetZoom, caps.zoom.min), caps.zoom.max);
            setZoomLevel(Number(initialZoom.toFixed(1)));
            await track
              .applyConstraints({
                advanced: [
                  ...(caps.focusMode?.includes('continuous') ? [{ focusMode: 'continuous' }] : []),
                  { zoom: initialZoom },
                ],
              } as unknown as MediaTrackConstraints)
              .catch(() => {});
          } else if (caps?.focusMode?.includes('continuous')) {
            await track
              .applyConstraints({ advanced: [{ focusMode: 'continuous' }] } as unknown as MediaTrackConstraints)
              .catch(() => {});
          }
        } catch {
          // Optional
        }
      }

      refocusInterval = window.setInterval(() => {
        if (!cancelled) triggerManualRefocus();
      }, 3000);

      // Spatial top-most IMEI 1 detector loop
      const DetectorCtor = (
        window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => NativeBarcodeDetector;
        }
      ).BarcodeDetector;

      if (DetectorCtor && videoEl) {
        try {
          const detector = new DetectorCtor({
            formats: ['code_128', 'code_39', 'itf', 'ean_13', 'upc_a', 'qr_code', 'data_matrix'],
          });
          const detectTick = async () => {
            if (cancelled) return;
            if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
              try {
                const found = await detector.detect(videoEl);
                if (found && found.length > 0 && !cancelled) {
                  const sorted = [...found].sort(
                    (a, b) => (a.boundingBox?.y ?? 0) - (b.boundingBox?.y ?? 0)
                  );
                  if (strictImeiRef.current) {
                    for (const b of sorted) {
                      const valid = extractValidImei1(b.rawValue || '', true);
                      if (valid) {
                        completeWithCode(valid);
                        return;
                      }
                    }
                  } else if (sorted[0]?.rawValue) {
                    completeWithCode(sorted[0].rawValue.trim());
                    return;
                  }
                }
              } catch {
                // Ignore frame decode error
              }
            }
            nativeDetectorTimer = window.setTimeout(detectTick, 140);
          };
          nativeDetectorTimer = window.setTimeout(detectTick, 250);
        } catch {
          // Use Html5Qrcode loop seamlessly
        }
      }
    };

    bootCamera().catch((err) => {
      if (cancelled) return;
      console.error('Camera init error:', err);
      setStatusText('Unable to access camera. Check browser camera permissions.');
    });

    return () => {
      cancelled = true;
      if (nativeDetectorTimer !== null) window.clearTimeout(nativeDetectorTimer);
      if (refocusInterval !== null) window.clearInterval(refocusInterval);
      stopActiveScanner();
    };
  }, [isOpen, facingMode, backLensIdx, backLenses.length, stopActiveScanner, triggerManualRefocus]);

  const toggleTorch = async () => {
    const nextTorch = !torchOn;
    setTorchOn(nextTorch);
    await applyCameraConstraints({ advanced: [{ torch: nextTorch }] });
  };

  const handleSetZoom = async (targetZoom: number) => {
    const min = zoomRange?.min ?? 1;
    const max = zoomRange?.max ?? 3;
    const clamped = Number(Math.min(Math.max(targetZoom, min), max).toFixed(1));
    setZoomLevel(clamped);
    await applyCameraConstraints({ advanced: [{ zoom: clamped }] });
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md">
      <div className="relative w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl text-white flex flex-col max-h-[95vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2 font-semibold text-sm min-w-0">
            <Camera className="w-5 h-5 text-red-500 shrink-0" />
            <span className="truncate">{title}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Full Live Camera Viewport */}
        <div
          ref={viewportWrapRef}
          onClick={(e) => triggerManualRefocus(e.clientX, e.clientY)}
          className="relative w-full h-[52vh] min-h-[280px] max-h-[440px] bg-black overflow-hidden cursor-crosshair select-none"
        >
          <div id="barcode-scanner-viewport" className="w-full h-full [&_video]:!w-full [&_video]:!h-full [&_video]:!object-cover" />

          {/* Center IMEI 1 Box */}
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <div className="w-[86%] max-w-[350px] h-[72px] border-2 border-emerald-400 rounded-xl relative bg-emerald-400/5">
              <div className="absolute inset-x-2 h-0.5 bg-red-500 animate-pulse top-1/2 -translate-y-1/2 shadow-[0_0_10px_#ef4444]" />
              <span className="absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-emerald-300 bg-black/75 px-2 py-0.5 rounded-full border border-emerald-500/40">
                {strictImeiOnly ? 'ALIGN IMEI 1 HERE (15 DIGITS)' : 'ALIGN BARCODE HERE'}
              </span>
            </div>
          </div>

          {tapRingPos && (
            <div
              style={{ left: tapRingPos.x - 24, top: tapRingPos.y - 24 }}
              className="absolute w-12 h-12 rounded-full border-2 border-amber-400 pointer-events-none animate-ping"
            />
          )}
        </div>

        {/* Status & Controls */}
        <div className="p-3 sm:p-4 bg-slate-900 border-t border-slate-800 space-y-2.5 shrink-0">
          <p className="text-center text-xs text-slate-300">{statusText}</p>
          {ignoredHint && (
            <p className="text-center text-[11px] text-amber-400 font-medium bg-amber-950/60 border border-amber-800/60 rounded-lg px-2 py-1">
              {ignoredHint}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                setBackLensIdx(0);
                setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
              }}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                facingMode === 'environment'
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'bg-amber-500 hover:bg-amber-600 text-black'
              }`}
              title="Switch between Back Camera and Front Camera"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{facingMode === 'environment' ? 'Switch to Front Cam' : 'Switch to Back Cam'}</span>
            </button>

            {facingMode === 'environment' && backLenses.length > 1 && (
              <button
                type="button"
                onClick={() => setBackLensIdx((prev) => (prev + 1) % backLenses.length)}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold transition"
                title="Cycle Rear Camera Lenses (Main / Wide / Macro)"
              >
                <span>Rear Lens {backLensIdx + 1}/{backLenses.length}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setStrictImeiOnly(!strictImeiOnly);
                setIgnoredHint(null);
              }}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                strictImeiOnly
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{strictImeiOnly ? 'IMEI 1 Lock' : 'Any Code'}</span>
            </button>

            <button
              type="button"
              onClick={() => triggerManualRefocus()}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition"
              title="Trigger Auto-Focus"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Refocus</span>
            </button>

            {hasTorch && (
              <button
                type="button"
                onClick={toggleTorch}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                  torchOn ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{torchOn ? 'Flash ON' : 'Flash'}</span>
              </button>
            )}

            {zoomRange && (
              <div className="flex items-center gap-1 bg-slate-800 rounded-lg p-0.5">
                {[1, 1.5, 2].map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => handleSetZoom(z)}
                    className={`px-2 py-1 rounded text-[11px] font-bold transition ${
                      Math.abs(zoomLevel - z) < 0.2
                        ? 'bg-red-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {z}x
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
