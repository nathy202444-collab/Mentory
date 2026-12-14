import React, { useEffect, useRef, useState } from 'react';
import { Camera, Keyboard, Search } from 'lucide-react';
import { Modal } from './Modal';

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onCodeDetected: (code: string) => void;
}

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
}

export function BarcodeScannerModal({
  open,
  onClose,
  onCodeDetected,
}: BarcodeScannerModalProps) {
  const [manualCode, setManualCode] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (!open) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      setCameraActive(false);
      setCameraError(null);
      setManualCode('');
    }
  }, [open]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const startCameraScan = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Browser camera access is not available in this context. Use USB scanner or manual entry below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const DetectorCtor = (window as unknown as { BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike }).BarcodeDetector;
      if (!DetectorCtor) {
        setCameraError('Camera opened, but native BarcodeDetector API is unsupported in this browser. Enter or scan with USB scanner below.');
        return;
      }

      const detector = new DetectorCtor({
        formats: ['code_128', 'code_39', 'ean_13', 'ean_8', 'qr_code'],
      });

      const scanFrame = async () => {
        if (!streamRef.current || !videoRef.current) return;
        try {
          const results = await detector.detect(videoRef.current);
          if (results.length > 0 && results[0].rawValue) {
            const val = results[0].rawValue.trim();
            stopCamera();
            onCodeDetected(val);
            onClose();
            return;
          }
        } catch {
          // Continue polling next frame
        }
        if (streamRef.current) {
          requestAnimationFrame(scanFrame);
        }
      };
      requestAnimationFrame(scanFrame);
    } catch {
      setCameraError('Could not access camera permission. Please use a USB barcode scanner or manual search.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    stopCamera();
    onCodeDetected(manualCode.trim());
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        stopCamera();
        onClose();
      }}
      title="Scan or Lookup Barcode"
      subtitle="Supports USB keyboard-wedge scanners, browser camera detection, or manual code lookup."
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-5">
        <form onSubmit={handleSubmit} className="space-y-3">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <Keyboard className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            USB Scanner / Manual Barcode, SKU, or Product Code
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              autoFocus
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Focus here and scan barcode, or type SKU..."
              className="ui-input font-mono flex-1"
            />
            <button
              type="submit"
              className="ui-btn-primary"
            >
              <Search className="w-4 h-4" />
              Lookup
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            USB scanners typically emulate keyboard input followed by Enter, automatically triggering lookup.
          </p>
        </form>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Browser Camera Scanner</span>
            {!cameraActive ? (
              <button
                type="button"
                onClick={startCameraScan}
                className="ui-btn-secondary h-8 px-3"
              >
                <Camera className="w-3.5 h-3.5" />
                Enable Camera
              </button>
            ) : (
              <button
                type="button"
                onClick={stopCamera}
                className="h-8 px-3 text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 rounded-md hover:bg-red-100 dark:hover:bg-red-950 transition-colors"
              >
                Stop Camera
              </button>
            )}
          </div>

          {cameraActive && (
            <div className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950 aspect-video">
              <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
            </div>
          )}

          {cameraError && (
            <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-md p-2.5">
              {cameraError}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
