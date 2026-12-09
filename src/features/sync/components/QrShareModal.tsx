import React, { useEffect, useRef, useState } from 'react';
import { Copy, Check, Wifi, X, AlertTriangle } from 'lucide-react';
import type { LanNetworkInfo } from '../../../../shared/protocol';

interface QrShareModalProps {
  roomId: string;
  isOpen: boolean;
  onClose: () => void;
}

export const QrShareModal: React.FC<QrShareModalProps> = ({ roomId, isOpen, onClose }) => {
  const [lanInfo, setLanInfo] = useState<LanNetworkInfo | null>(null);
  const [selectedUrl, setSelectedUrl] = useState<string>('');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      prevFocusRef.current?.focus();
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    void fetch('/api/lan-info', { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error('Failed to load LAN info');
        return r.json() as Promise<LanNetworkInfo>;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setLanInfo(data);
        const firstUrl = data.urls[0]?.url;
        const base = firstUrl || window.location.origin;
        setSelectedUrl(`${base}/room/${roomId}`);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSelectedUrl(`${window.location.origin}/room/${roomId}`);
        }
      });
    return () => controller.abort();
  }, [isOpen, roomId]);

  useEffect(() => {
    if (!isOpen || !selectedUrl) return;
    const controller = new AbortController();
    setQrError(null);
    setQrDataUrl('');
    void fetch(`/api/qr?url=${encodeURIComponent(selectedUrl)}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error('Unable to generate QR code');
        return r.json() as Promise<{ dataUrl?: string }>;
      })
      .then((d) => {
        if (!controller.signal.aborted && d.dataUrl) {
          setQrDataUrl(d.dataUrl);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setQrError(err instanceof Error ? err.message : 'QR generation failed');
      });
    return () => controller.abort();
  }, [isOpen, selectedUrl]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    if (!selectedUrl) return;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(selectedUrl);
        ok = true;
      }
    } catch {
      // Fallback below
    }
    if (!ok) {
      try {
        const el = document.createElement('textarea');
        el.value = selectedUrl;
        document.body.appendChild(el);
        el.select();
        ok = document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        ok = false;
      }
    }
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1800);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-share-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    >
      <div className="w-full max-w-md rounded-3xl border border-white/15 bg-[#16161a]/95 p-6 shadow-2xl backdrop-blur-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[#fa243c]">
            <Wifi className="h-5 w-5" />
            <h2 id="qr-share-modal-title" className="text-lg font-semibold text-white">
              Invite WiFi / LAN Speakers
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close invite dialog"
            className="rounded-full p-1.5 text-white/50 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-2 text-sm text-white/60">
          Scan this QR code from any phone or laptop on the same WiFi or LAN network.
        </p>

        {lanInfo && !lanInfo.ytDlpAvailable && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <code>yt-dlp</code> was not detected on the host PATH.
            </span>
          </div>
        )}

        <div className="mt-5 flex justify-center">
          <div className="rounded-2xl border border-white/10 bg-white p-3 shadow-xl">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="Room QR Code" className="h-48 w-48 rounded-lg" />
            ) : qrError ? (
              <div className="flex h-48 w-48 items-center justify-center px-3 text-center text-xs text-rose-600">
                {qrError}
              </div>
            ) : (
              <div className="flex h-48 w-48 items-center justify-center text-xs text-zinc-500">
                Generating QR...
              </div>
            )}
          </div>
        </div>

        {lanInfo && lanInfo.urls.length > 1 && (
          <div className="mt-4">
            <label htmlFor="qr-network-interface" className="block text-xs font-medium text-white/60">
              Network Interface
            </label>
            <select
              id="qr-network-interface"
              value={selectedUrl}
              onChange={(e) => setSelectedUrl(e.target.value)}
              className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:border-[#fa243c] focus:outline-none"
            >
              {lanInfo.urls.map((entry) => {
                const full = `${entry.url}/room/${roomId}`;
                return (
                  <option key={entry.ip} value={full}>
                    {entry.interfaceName} — {entry.ip}
                  </option>
                );
              })}
            </select>
          </div>
        )}

        <div className="mt-4 flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3 py-2">
          <code className="flex-1 truncate text-xs text-rose-300">{selectedUrl}</code>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-3 py-1 text-xs font-medium text-white hover:bg-white/20"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#fa243c]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default QrShareModal;
