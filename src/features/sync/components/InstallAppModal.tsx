import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Laptop, Monitor, Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

type PlatformId = 'ios' | 'android' | 'macos' | 'windows';

let cachedPromptEvent: BeforeInstallPromptEvent | null = null;
let cachedInstalled = false;
const promptListeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    cachedPromptEvent = e as BeforeInstallPromptEvent;
    cachedInstalled = false;
    promptListeners.forEach((cb) => cb());
  });

  window.addEventListener('appinstalled', () => {
    cachedPromptEvent = null;
    cachedInstalled = true;
    promptListeners.forEach((cb) => cb());
  });
}

function detectPlatform(): PlatformId | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;

  if (/iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/Android/i.test(ua)) {
    return 'android';
  }
  if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
    return 'macos';
  }
  if (/Win/i.test(platform) || /Windows/i.test(ua)) {
    return 'windows';
  }
  return null;
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    nav.standalone === true
  );
}

interface PlatformInstruction {
  id: PlatformId;
  name: string;
  path: string;
  detail: string;
  icon: React.ReactNode;
}

const PLATFORM_INSTRUCTIONS: PlatformInstruction[] = [
  {
    id: 'ios',
    name: 'iOS',
    path: 'Safari → Share → Add to Home Screen',
    detail: 'Tap the Share icon at the bottom of Safari, then choose Add to Home Screen.',
    icon: <Smartphone className="h-4 w-4 text-[#fa243c]" />,
  },
  {
    id: 'android',
    name: 'Android',
    path: 'Chrome → Install App',
    detail: 'Use the 1-click Install App button above or open Chrome menu (⋮) → Install app.',
    icon: <Smartphone className="h-4 w-4 text-[#fa243c]" />,
  },
  {
    id: 'macos',
    name: 'macOS',
    path: 'Safari/Chrome → Add to Dock / Install',
    detail: 'In Safari click File → Add to Dock, or in Chrome click the Install icon in the address bar.',
    icon: <Laptop className="h-4 w-4 text-[#fa243c]" />,
  },
  {
    id: 'windows',
    name: 'Windows',
    path: 'Edge/Chrome → Install Moshpit',
    detail: 'Click Install App above or use the App Available icon in the Edge/Chrome address bar.',
    icon: <Monitor className="h-4 w-4 text-[#fa243c]" />,
  },
];

export interface InstallAppModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const InstallAppModal: React.FC<InstallAppModalProps> = ({ isOpen, onClose }) => {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(
    () => cachedPromptEvent
  );
  const [installed, setInstalled] = useState<boolean>(() => cachedInstalled || isStandaloneMode());
  const [installing, setInstalling] = useState(false);

  const detectedPlatform = useMemo(() => detectPlatform(), []);

  useEffect(() => {
    const syncState = () => {
      setPromptEvent(cachedPromptEvent);
      setInstalled(cachedInstalled || isStandaloneMode());
    };
    promptListeners.add(syncState);
    syncState();
    return () => {
      promptListeners.delete(syncState);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleInstallClick = useCallback(async () => {
    if (!promptEvent) return;
    setInstalling(true);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        cachedPromptEvent = null;
        cachedInstalled = true;
        setPromptEvent(null);
        setInstalled(true);
      }
    } finally {
      setInstalling(false);
    }
  }, [promptEvent]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-app-modal-title"
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-white/15 bg-[#16161a]/95 p-6 text-white shadow-2xl backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#fa243c]/15 text-[#fa243c]">
              <Download className="h-5 w-5" />
            </div>
            <div>
              <h2 id="install-app-modal-title" className="text-lg font-semibold text-white">
                Install Moshpit
              </h2>
              <p className="text-xs text-white/60">
                Standalone app for faster WiFi/LAN playback
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install dialog"
            className="rounded-full p-1.5 text-white/50 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {installed && (
          <div className="mt-4 flex items-center gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>Moshpit is installed and ready to launch from your home screen or dock.</span>
          </div>
        )}

        {promptEvent && !installed && (
          <div className="mt-4 rounded-2xl border border-[#fa243c]/30 bg-[#fa243c]/10 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-white">Ready for 1-click install</p>
                <p className="text-xs text-white/65">
                  Install directly to your device for a native app window.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleInstallClick()}
                disabled={installing}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#fa243c] px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#fa243c]/30 transition hover:bg-[#ff374e] disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" />
                {installing ? 'Installing...' : 'Install App'}
              </button>
            </div>
          </div>
        )}

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {PLATFORM_INSTRUCTIONS.map((item) => {
            const isCurrent = detectedPlatform === item.id;
            return (
              <div
                key={item.id}
                className={`rounded-2xl border p-3.5 transition ${
                  isCurrent
                    ? 'border-[#fa243c]/45 bg-white/[0.08]'
                    : 'border-white/10 bg-white/[0.04]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {item.icon}
                    <span className="text-sm font-semibold text-white">{item.name}</span>
                  </div>
                  {isCurrent && (
                    <span className="rounded-full bg-[#fa243c]/20 px-2 py-0.5 text-[10px] font-semibold text-[#fa243c]">
                      This device
                    </span>
                  )}
                </div>
                <p className="mt-2 text-xs font-medium text-rose-200">{item.path}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-white/60">{item.detail}</p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default InstallAppModal;
