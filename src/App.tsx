import React, { useCallback, useEffect, useState } from 'react';
import { Download, Wifi, Youtube } from 'lucide-react';
import { AdBanner } from '~components/AdBanner';
import { InstallAppModal } from '~features/sync/components/InstallAppModal';
import { RoomWorkspace } from '~features/sync/components/RoomWorkspace';

function parseInitialRoomFromPath(): string | null {
  const match = /^\/room\/([a-zA-Z0-9_-]+)/.exec(window.location.pathname);
  return match ? match[1] : null;
}

function generateRoomCode(): string {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

export const App: React.FC = () => {
  const [activeRoom, setActiveRoom] = useState<string | null>(() => parseInitialRoomFromPath());
  const [roomInput, setRoomInput] = useState('');
  const [installOpen, setInstallOpen] = useState(false);
  const [username, setUsername] = useState(() => {
    const saved = localStorage.getItem('moshpit_username');
    if (saved) return saved;
    const generated = `Speaker-${Math.floor(10 + Math.random() * 89)}`;
    localStorage.setItem('moshpit_username', generated);
    return generated;
  });

  useEffect(() => {
    const handlePopState = () => {
      setActiveRoom(parseInitialRoomFromPath());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const enterRoom = useCallback(
    (code: string) => {
      const cleanCode = code.trim() || generateRoomCode();
      const cleanName = username.trim() || 'Guest';
      if (cleanName !== username) {
        setUsername(cleanName);
      }
      localStorage.setItem('moshpit_username', cleanName);
      window.history.pushState({}, '', `/room/${cleanCode}`);
      setActiveRoom(cleanCode);
    },
    [username]
  );

  const leaveRoom = useCallback(() => {
    window.history.pushState({}, '', '/');
    setActiveRoom(null);
  }, []);

  if (activeRoom) {
    return <RoomWorkspace roomId={activeRoom} username={username} onLeave={leaveRoom} />;
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#0a0a0c] p-4 text-white">
      {/* Apple Music ambient radial glow */}
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[480px] w-[480px] -translate-x-1/2 rounded-full bg-[#fa243c]/20 blur-[140px]" />
      <div className="pointer-events-none absolute -bottom-40 right-1/4 h-[360px] w-[360px] rounded-full bg-rose-700/15 blur-[140px]" />

      <div className="relative z-10 w-full max-w-md rounded-3xl border border-white/10 bg-white/[0.06] p-8 shadow-[0_24px_80px_rgba(0,0,0,0.65)] backdrop-blur-2xl">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <img
              src="/logo.jpg"
              alt="Moshpit"
              className="h-12 w-12 rounded-2xl object-cover shadow-lg shadow-[#fa243c]/30"
            />
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white">Moshpit</h1>
              <p className="text-xs text-white/60">Spatial & Synchronized WiFi Audio</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setInstallOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white/90 transition hover:bg-white/20"
          >
            <Download className="h-3.5 w-3.5 text-[#fa243c]" />
            Install
          </button>
        </div>

        <div className="mt-6 flex flex-wrap gap-2 text-xs text-white/70">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1">
            <Wifi className="h-3.5 w-3.5 text-[#fa243c]" /> WiFi & LAN Sync
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1">
            <Youtube className="h-3.5 w-3.5 text-[#fa243c]" /> YouTube Music & Video
          </span>
        </div>

        <div className="mt-7 space-y-4">
          <div>
            <label htmlFor="speaker-name-input" className="block text-xs font-medium text-white/60">
              Speaker / Device Name
            </label>
            <input
              id="speaker-name-input"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g., Living Room Mac"
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/35 px-3.5 py-2.5 text-sm text-white placeholder-white/30 focus:border-[#fa243c] focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => enterRoom(generateRoomCode())}
            className="w-full rounded-xl bg-[#fa243c] py-3 text-sm font-semibold text-white shadow-lg shadow-[#fa243c]/25 transition hover:bg-[#ff374e] active:scale-[0.99]"
          >
            Create Listening Room
          </button>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-white/10" />
            <span className="mx-3 text-xs text-white/40">or join with code</span>
            <div className="flex-grow border-t border-white/10" />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (roomInput.trim()) enterRoom(roomInput);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              aria-label="Room code"
              value={roomInput}
              onChange={(e) => setRoomInput(e.target.value)}
              placeholder="6-digit room code"
              className="flex-1 rounded-xl border border-white/10 bg-black/35 px-3.5 py-2.5 font-mono text-sm text-white placeholder-white/30 focus:border-[#fa243c] focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-xl border border-white/10 bg-white/10 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-white/15"
            >
              Join
            </button>
          </form>
        </div>
      </div>

      <AdBanner
        slot={import.meta.env.VITE_ADSENSE_SLOT_LANDING as string | undefined}
        className="relative z-10 mt-4 w-full max-w-md"
      />

      <InstallAppModal isOpen={installOpen} onClose={() => setInstallOpen(false)} />
    </div>
  );
};

export default App;
