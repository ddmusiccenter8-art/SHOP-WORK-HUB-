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
  const viewportWrapRef = useRef<HTMLDivElement | null>(null);
  const onScanSuccessRef = useRef(onScanSuccess);
  const onCloseRef = useRef(onClose);

  const [strictImeiOnly, setStrictImeiOnly] = useState(mode === 'imei1');
  const strictImeiRef = useRef(strictImeiOnly);

  const [cameraIds, setCameraIds] = useState<Array<{ id: string; label: string }>>([]);
  const [selectedCameraIdx, setSelectedCameraIdx] = useState(0);
  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1.5);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number } | null>(null);
  const [statusText, setStatusText] = useState('Starting HD auto-focus camera...');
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

  const applyCameraConstraints = useCallback(async (constraints: Record<string, unknown>) => {
    const inst = scannerRef.current as unknown as {
      applyVideoConstraints?: (c: object) => Promise<void>;
    } | null;
    if (!inst?.applyVideoConstraints) return;
    try {
      await inst.applyVideoConstraints(constraints);
    } catch {
      // Hardware capability optional on some devices
    }
  }, []);

  const triggerManualRefocus = useCallback(
    async (clientX?: number, clientY?: number) => {
      if (clientX !== undefined && clientY !== undefined && viewportWrapRef.current) {
        const rect = viewportWrapRef.current.getBoundingClientRect();
        setTapRingPos({ x: clientX - rect.left, y: clientY - rect.top });
        setTimeout(() => setTapRingPos(null), 700);
      }

      const inst = scannerRef.current as unknown as {
        applyVideoConstraints?: (c: object) => Promise<void>;
      } | null;
      if (inst?.applyVideoConstraints) {
        try {
          await inst.applyVideoConstraints({ advanced: [{ focusMode: 'single-shot' }] });
        } catch {
          // Fallback directly to continuous focus
        }
        try {
          await inst.applyVideoConstraints({ advanced: [{ focusMode: 'continuous' }] });
        } catch {
          // Ignore if browser doesn't expose focusMode
        }
      }

      // Also pulse HTML5 video track constraints directly for mobile Safari/Chrome
      const videoEl = viewportWrapRef.current?.querySelector('video');
      const track = (videoEl?.srcObject as MediaStream | null)?.getVideoTracks?.()[0];
      if (track?.applyConstraints) {
        try {
          await track.applyConstraints({ advanced: [{ focusMode: 'single-shot' }] } as unknown as MediaTrackConstraints);
        } catch {
          // Optional
        }
        try {
          await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] } as unknown as MediaTrackConstraints);
        } catch {
          // Optional
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!isOpen) {
      if (scannerRef.current) {
        const cur = scannerRef.current;
        scannerRef.current = null;
        cur.stop().catch(() => {});
      }
      return;
    }

    let cancelled = false;
    let nativeDetectorTimer: number | null = null;
    let refocusInterval: number | null = null;

    setIgnoredHint(null);
    setTorchOn(false);
    setHasTorch(false);
    setZoomRange(null);
    setStatusText('Starting HD auto-focus camera...');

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

    const completeWithCode = (code: string) => {
      if (cancelled) return;
      cancelled = true;
      if (nativeDetectorTimer !== null) window.clearTimeout(nativeDetectorTimer);
      if (refocusInterval !== null) window.clearInterval(refocusInterval);
      playSound('beep');
      onScanSuccessRef.current(code);
      const cur = scannerRef.current;
      scannerRef.current = null;
      if (cur) {
        cur.stop().catch(() => {}).finally(() => onCloseRef.current());
      } else {
        onCloseRef.current();
      }
    };

    const handleRawDecoded = (decodedText: string) => {
      if (cancelled) return;
      const raw = decodedText.trim();
      if (strictImeiRef.current) {
        const validImei1 = extractValidImei1(raw, true);
        if (!validImei1) {
          setIgnoredHint(`Ignoring non-IMEI "${raw.slice(0, 18)}" — align green box over 15-digit IMEI 1`);
          return;
        }
        completeWithCode(validImei1);
        return;
      }
      completeWithCode(raw);
    };

    const startScanner = async () => {
      let chosenCameraIdOrConstraint: string | MediaTrackConstraints = { facingMode: 'environment' };

      try {
        const cams = await Html5Qrcode.getCameras();
        if (cams && cams.length > 0 && !cancelled) {
          const mapped = cams.map((c) => ({ id: c.id, label: c.label || 'Camera' }));
          setCameraIds(mapped);

          // Prefer main rear camera over ultra-wide or front cameras for crisp barcode macro focus
          const preferredIdx = mapped.findIndex((c) => {
            const lbl = c.label.toLowerCase();
            return (
              (lbl.includes('back') || lbl.includes('rear') || lbl.includes('environment')) &&
              !lbl.includes('ultra') &&
              !lbl.includes('wide 0.5') &&
              !lbl.includes('macro')
            );
          });

          const idxToUse =
            selectedCameraIdx > 0 && selectedCameraIdx < mapped.length
              ? selectedCameraIdx
              : preferredIdx >= 0
              ? preferredIdx
              : mapped.length - 1;

          chosenCameraIdOrConstraint = mapped[idxToUse]?.id || chosenCameraIdOrConstraint;
        }
      } catch {
        // Fallback to facingMode: environment
      }

      const config = {
        fps: 24,
        qrbox: (viewW: number, viewH: number) => ({
          width: Math.min(Math.round(viewW * 0.88), 380),
          height: Math.min(Math.max(76, Math.round(viewH * 0.24)), 120),
        }),
        videoConstraints: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        experimentalFeatures: {
          useBarCodeDetectorIfSupported: true,
        },
      };

      try {
        await html5QrCode.start(chosenCameraIdOrConstraint, config, handleRawDecoded, () => {});
      } catch {
        await html5QrCode.start(
          { facingMode: 'environment' },
          { fps: 20, qrbox: { width: 290, height: 90 } },
          handleRawDecoded,
          () => {}
        );
      }
    };

    startScanner()
      .then(async () => {
        if (cancelled) return;
        setStatusText(
          strictImeiRef.current
            ? 'Full view active — fit IMEI 1 barcode inside the center box (Tap video to autofocus)'
            : 'Align barcode inside the center box (Tap video to autofocus)'
        );

        // Configure continuous autofocus, torch & comfortable 1.5x barcode zoom if hardware supports it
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
              const initialZoom = Math.min(Math.max(1.5, caps.zoom.min), caps.zoom.max);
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
            // Optional capabilities
          }
        }

        // Periodic gentle AF nudge every 3s in case phone camera focus drifts
        refocusInterval = window.setInterval(() => {
          if (!cancelled) triggerManualRefocus();
        }, 3000);

        // Spatial top-most IMEI 1 loop using native BarcodeDetector when browser supports it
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
                    // Sort top-to-bottom (smallest y first = top-most IMEI 1 on phone box labels!)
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
                  // Ignore single-frame decode error
                }
              }
              nativeDetectorTimer = window.setTimeout(detectTick, 140);
            };
            nativeDetectorTimer = window.setTimeout(detectTick, 250);
          } catch {
            // Rely on Html5Qrcode fallback seamlessly
          }
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Camera init error:', err);
        setStatusText('Unable to access camera. Check HTTPS & browser camera permission.');
      });

    return () => {
      cancelled = true;
      if (nativeDetectorTimer !== null) window.clearTimeout(nativeDetectorTimer);
      if (refocusInterval !== null) window.clearInterval(refocusInterval);
      if (scannerRef.current) {
        const cur = scannerRef.current;
        scannerRef.current = null;
        cur.stop().catch(() => {});
      }
    };
  }, [isOpen, selectedCameraIdx, triggerManualRefocus]);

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

        {/* Full Live Camera Viewport (tap anywhere to trigger hardware autofocus) */}
        <div
          ref={viewportWrapRef}
          onClick={(e) => triggerManualRefocus(e.clientX, e.clientY)}
          className="relative w-full h-[52vh] min-h-[280px] max-h-[440px] bg-black overflow-hidden cursor-crosshair select-none"
        >
          <div id="barcode-scanner-viewport" className="w-full h-full [&_video]:!w-full [&_video]:!h-full [&_video]:!object-cover" />

          {/* Clean IMEI-1 Sized Reticle Box without darkening the full camera view */}
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <div className="w-[86%] max-w-[350px] h-[72px] border-2 border-emerald-400 rounded-xl relative bg-emerald-400/5">
              <div className="absolute inset-x-2 h-0.5 bg-red-500 animate-pulse top-1/2 -translate-y-1/2 shadow-[0_0_10px_#ef4444]" />
              <span className="absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-emerald-300 bg-black/75 px-2 py-0.5 rounded-full border border-emerald-500/40">
                {strictImeiOnly ? 'ALIGN IMEI 1 HERE (15 DIGITS)' : 'ALIGN BARCODE HERE'}
              </span>
            </div>
          </div>

          {/* Tap-to-focus visual ring */}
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
              <span>{strictImeiOnly ? 'IMEI 1 Lock: ON' : 'Any Barcode'}</span>
            </button>

            <button
              type="button"
              onClick={() => triggerManualRefocus()}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition"
              title="Trigger Camera Auto-Focus"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Refocus</span>
            </button>

            {cameraIds.length > 1 && (
              <button
                type="button"
                onClick={() => setSelectedCameraIdx((prev) => (prev + 1) % cameraIds.length)}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold transition"
                title="Switch Rear/Front Camera Lens"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Lens</span>
              </button>
            )}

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
