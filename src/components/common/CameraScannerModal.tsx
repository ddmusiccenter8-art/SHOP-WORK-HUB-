import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, X, Zap, ZoomIn, ZoomOut } from 'lucide-react';
import { playSound } from '../../utils';

interface CameraScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScanSuccess: (decodedText: string) => void;
  title?: string;
}

export const CameraScannerModal: React.FC<CameraScannerModalProps> = ({
  isOpen,
  onClose,
  onScanSuccess,
  title = 'Scan Barcode / IMEI'
}) => {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [statusText, setStatusText] = useState('Initializing camera...');

  useEffect(() => {
    if (!isOpen) {
      if (scannerRef.current) {
        scannerRef.current.stop().catch(() => {}).finally(() => {
          scannerRef.current = null;
        });
      }
      return;
    }

    const scannerId = 'barcode-scanner-viewport';
    const html5QrCode = new Html5Qrcode(scannerId, {
      formatsToSupport: [
        Html5QrcodeSupportedFormats.CODE_128,
        Html5QrcodeSupportedFormats.EAN_13,
        Html5QrcodeSupportedFormats.QR_CODE,
        Html5QrcodeSupportedFormats.CODE_39,
        Html5QrcodeSupportedFormats.UPC_A
      ],
      verbose: false
    });
    scannerRef.current = html5QrCode;

    const config = {
      fps: 15,
      qrbox: { width: 280, height: 160 },
      aspectRatio: 1.0,
      experimentalFeatures: {
        useBarCodeDetectorIfSupported: true
      }
    };

    html5QrCode.start(
      { facingMode: "environment" },
      config,
      (decodedText) => {
        playSound('beep');
        onScanSuccess(decodedText.trim());
        html5QrCode.stop().catch(() => {}).finally(() => {
          scannerRef.current = null;
          onClose();
        });
      },
      () => {
        // Scanning in progress
      }
    ).then(() => {
      setStatusText('Align barcode/IMEI within the laser frame');
      // Check torch and zoom capabilities
      try {
        const track = (html5QrCode as unknown as { getRunningTrackCapabilities?: () => MediaTrackCapabilities }).getRunningTrackCapabilities?.();
        if (track && 'torch' in track) setHasTorch(true);
      } catch {}
    }).catch(err => {
      console.error("Camera init error:", err);
      setStatusText('Unable to access camera. Please allow camera permissions.');
    });

    return () => {
      if (scannerRef.current) {
        scannerRef.current.stop().catch(() => {}).finally(() => {
          scannerRef.current = null;
        });
      }
    };
  }, [isOpen, onClose, onScanSuccess]);

  const toggleTorch = async () => {
    if (!scannerRef.current) return;
    try {
      const nextTorch = !torchOn;
      await (scannerRef.current as unknown as { applyVideoConstraints: (c: object) => Promise<void> }).applyVideoConstraints({
        advanced: [{ torch: nextTorch }]
      });
      setTorchOn(nextTorch);
    } catch (e) {
      console.warn("Torch error:", e);
    }
  };

  const handleZoom = async (delta: number) => {
    if (!scannerRef.current) return;
    try {
      const newZoom = Math.min(Math.max(zoomLevel + delta, 1), 3);
      await (scannerRef.current as unknown as { applyVideoConstraints: (c: object) => Promise<void> }).applyVideoConstraints({
        advanced: [{ zoom: newZoom }]
      });
      setZoomLevel(newZoom);
    } catch (e) {
      console.warn("Zoom error:", e);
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
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Viewport */}
        <div className="relative w-full aspect-square bg-black flex items-center justify-center overflow-hidden">
          <div id="barcode-scanner-viewport" className="w-full h-full" />
          
          {/* Viewfinder laser animation */}
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <div className="w-64 h-36 border-2 border-dashed border-red-500/70 rounded-xl relative">
              <div className="absolute inset-x-0 h-0.5 bg-red-500 animate-pulse top-1/2 -translate-y-1/2 shadow-[0_0_8px_#ef4444]" />
            </div>
          </div>
        </div>

        {/* Status & Controls */}
        <div className="p-4 bg-slate-900/90 border-t border-slate-800 space-y-3">
          <p className="text-center text-xs text-slate-400">{statusText}</p>

          <div className="flex items-center justify-center gap-3">
            {hasTorch && (
              <button
                type="button"
                onClick={toggleTorch}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  torchOn ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Zap className="w-4 h-4" />
                <span>{torchOn ? 'Torch On' : 'Torch'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleZoom(0.5)}
              className="flex items-center gap-1 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-slate-300 transition"
            >
              <ZoomIn className="w-4 h-4" />
              <span>Zoom +</span>
            </button>

            <button
              type="button"
              onClick={() => handleZoom(-0.5)}
              className="flex items-center gap-1 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-slate-300 transition"
            >
              <ZoomOut className="w-4 h-4" />
              <span>Zoom -</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
