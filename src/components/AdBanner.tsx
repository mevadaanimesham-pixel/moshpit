import React, { useEffect, useRef } from 'react';

interface AdBannerProps {
  slot?: string;
  className?: string;
}

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

const ADSENSE_CLIENT = (import.meta.env.VITE_ADSENSE_CLIENT as string | undefined)?.trim() ?? '';

function ensureAdSenseScript(client: string): void {
  if (!client || typeof document === 'undefined') return;
  const existing = document.querySelector<HTMLScriptElement>('script[data-moshpit-adsense="true"]');
  if (existing) return;
  const script = document.createElement('script');
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.dataset.moshpitAdsense = 'true';
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
  document.head.appendChild(script);
}

export const AdBanner: React.FC<AdBannerProps> = React.memo(({ slot, className = '' }) => {
  const pushedRef = useRef(false);
  const cleanSlot = slot?.trim() ?? '';
  const isConfigured = Boolean(ADSENSE_CLIENT && cleanSlot);

  useEffect(() => {
    if (!isConfigured || pushedRef.current) return;
    ensureAdSenseScript(ADSENSE_CLIENT);
    try {
      window.adsbygoogle = window.adsbygoogle ?? [];
      window.adsbygoogle.push({});
      pushedRef.current = true;
    } catch {
      // Ignore AdSense push errors when blocked by adblockers
    }
  }, [isConfigured]);

  if (!isConfigured) {
    return (
      <div
        className={`flex items-center justify-center rounded-2xl border border-dashed border-white/10 bg-white/[0.03] px-3 py-2 text-[10px] tracking-wide text-white/35 uppercase ${className}`}
      >
        Ad Slot (Set VITE_ADSENSE_CLIENT &amp; Slot ID)
      </div>
    );
  }

  return (
    <div className={`overflow-hidden rounded-2xl border border-white/10 bg-black/25 ${className}`}>
      <ins
        className="adsbygoogle block w-full"
        style={{ display: 'block' }}
        data-ad-client={ADSENSE_CLIENT}
        data-ad-slot={cleanSlot}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </div>
  );
});

export default AdBanner;
