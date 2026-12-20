'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Camera barcode reader using the browser's BarcodeDetector (Chrome on
 * Android). Where it isn't available the button is hidden and AWBs are typed.
 */
export const canScan = () => typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

export default function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState('');

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let seen = '';
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const detector = new (window as any).BarcodeDetector({ formats: ['code_128', 'code_39', 'qr_code', 'ean_13', 'itf'] });
        timer = setInterval(async () => {
          if (!video.current) return;
          const codes = await detector.detect(video.current).catch(() => []);
          const v = codes[0]?.rawValue?.trim();
          if (v && v !== seen) {
            seen = v;
            setLast(v);
            onCode(v);
            navigator.vibrate?.(80);
          }
        }, 350);
      } catch {
        setError('Camera not available. Type the AWB number instead.');
      }
    })();
    return () => {
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  return (
    <div className="f-scan">
      {error ? <p>{error}</p> : <video ref={video} playsInline muted />}
      <div className="f-row" style={{ marginTop: 8 }}>
        <span>{last ? `Last: ${last}` : 'Point at the AWB barcode'}</span>
        <button type="button" className="f-btn" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}
