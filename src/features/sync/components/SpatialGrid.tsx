import React, { useCallback, useRef } from 'react';
import { Radio, Volume2 } from 'lucide-react';
import type { RoomClient, SpatialPosition } from '../../../../shared/protocol';

interface SpatialGridProps {
  clients: RoomClient[];
  yourClientId: string;
  listeningSource: SpatialPosition;
  spatialEnabled: boolean;
  onToggleSpatial: (enabled: boolean) => void;
  onMoveListeningSource: (pos: SpatialPosition) => void;
}

export const SpatialGrid: React.FC<SpatialGridProps> = ({
  clients,
  yourClientId,
  listeningSource,
  spatialEnabled,
  onToggleSpatial,
  onMoveListeningSource,
}) => {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const lastEmitRef = useRef<number>(0);

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number, force = false) => {
      if (!gridRef.current) return;
      const now = performance.now();
      if (!force && now - lastEmitRef.current < 80) return;
      lastEmitRef.current = now;

      const rect = gridRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = Math.round(Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)));
      const y = Math.round(Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)));
      onMoveListeningSource({ x, y });
    },
    [onMoveListeningSource]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!spatialEnabled) return;
      const step = e.shiftKey ? 10 : 4;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else return;

      e.preventDefault();
      onMoveListeningSource({
        x: Math.max(0, Math.min(100, listeningSource.x + dx)),
        y: Math.max(0, Math.min(100, listeningSource.y + dy)),
      });
    },
    [spatialEnabled, listeningSource, onMoveListeningSource]
  );

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/[0.05] p-4 backdrop-blur-xl">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-[#fa243c]" />
          <h3 className="text-xs font-semibold tracking-wide text-white/90 uppercase">
            Spatial Audio
          </h3>
        </div>
        <button
          type="button"
          onClick={() => onToggleSpatial(!spatialEnabled)}
          className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
            spatialEnabled
              ? 'bg-[#fa243c] text-white shadow-sm shadow-[#fa243c]/40'
              : 'bg-white/10 text-white/60 hover:text-white'
          }`}
        >
          {spatialEnabled ? 'Spatial On' : 'Spatial Off'}
        </button>
      </div>

      <div
        ref={gridRef}
        role="application"
        tabIndex={spatialEnabled ? 0 : -1}
        aria-label={`Spatial audio listening source at ${listeningSource.x}% horizontal, ${listeningSource.y}% vertical. Use arrow keys or drag to move.`}
        onKeyDown={handleKeyDown}
        onPointerDown={(e) => {
          if (!spatialEnabled) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromPointer(e.clientX, e.clientY, true);
        }}
        onPointerMove={(e) => {
          if (!spatialEnabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (!spatialEnabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          updateFromPointer(e.clientX, e.clientY, true);
        }}
        className={`relative aspect-square w-full touch-none overflow-hidden rounded-xl border border-white/10 bg-black/45 focus:ring-2 focus:ring-[#fa243c] focus:outline-none ${
          spatialEnabled ? 'cursor-crosshair' : 'opacity-55'
        }`}
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.12) 1px, transparent 0)',
          backgroundSize: '20px 20px',
        }}
      >
        {/* Listening source */}
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${listeningSource.x}%`, top: `${listeningSource.y}%` }}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#fa243c]/25 ring-2 ring-[#fa243c]">
            <Volume2 className="h-4 w-4 text-[#fa243c]" />
          </div>
        </div>

        {/* Connected speakers */}
        {clients.map((c) => {
          const isMe = c.clientId === yourClientId;
          return (
            <div
              key={c.clientId}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${c.position.x}%`, top: `${c.position.y}%` }}
            >
              <div
                className={`flex flex-col items-center rounded-lg px-2 py-1 text-[10px] font-medium shadow backdrop-blur ${
                  isMe
                    ? 'bg-white/20 text-white ring-1 ring-white/50'
                    : 'bg-black/65 text-white/85 ring-1 ring-white/15'
                }`}
              >
                <span className="max-w-[72px] truncate">{c.username}</span>
                <span className="text-[9px] text-rose-300">{Math.round(c.gain * 100)}%</span>
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-[11px] text-white/45">
        {spatialEnabled
          ? 'Drag the crimson source to balance speaker volume across devices.'
          : 'Enable Spatial Audio to balance speaker volume by room position.'}
      </p>
    </div>
  );
};

export default SpatialGrid;
