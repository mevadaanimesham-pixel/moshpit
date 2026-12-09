import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GripHorizontal } from 'lucide-react';

export interface WindowBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface FloatingWindowProps {
  id: string;
  title?: string;
  headerRight?: React.ReactNode;
  headerLeft?: React.ReactNode;
  defaultBounds: WindowBounds;
  minWidth?: number;
  minHeight?: number;
  resetToken: number;
  zIndex: number;
  onFocus: (id: string) => void;
  children: React.ReactNode;
  className?: string;
}

const STORAGE_PREFIX = 'moshpit_win_v1_';

function loadBounds(id: string, fallback: WindowBounds): WindowBounds {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${id}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<WindowBounds>;
    if (
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      typeof parsed.w === 'number' &&
      typeof parsed.h === 'number'
    ) {
      return {
        x: Math.max(8, parsed.x),
        y: Math.max(8, parsed.y),
        w: Math.max(220, parsed.w),
        h: Math.max(120, parsed.h),
      };
    }
  } catch {
    // Ignore invalid storage
  }
  return fallback;
}

export const FloatingWindow: React.FC<FloatingWindowProps> = ({
  id,
  title,
  headerLeft,
  headerRight,
  defaultBounds,
  minWidth = 280,
  minHeight = 140,
  resetToken,
  zIndex,
  onFocus,
  children,
  className = '',
}) => {
  const [bounds, setBounds] = useState<WindowBounds>(() => loadBounds(id, defaultBounds));
  const [isDragging, setIsDragging] = useState(false);
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;

  useEffect(() => {
    if (resetToken === 0) return;
    setBounds(defaultBounds);
    try {
      localStorage.removeItem(`${STORAGE_PREFIX}${id}`);
    } catch {
      // Ignore
    }
  }, [resetToken, defaultBounds, id]);

  const persistBounds = useCallback(
    (next: WindowBounds) => {
      try {
        localStorage.setItem(`${STORAGE_PREFIX}${id}`, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
    },
    [id]
  );

  const handleDragStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('button, input, select, a')) return;
      onFocus(id);
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsDragging(true);
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = boundsRef.current;

      const onMove = (ev: PointerEvent) => {
        const maxX = Math.max(16, window.innerWidth - 120);
        const maxY = Math.max(16, window.innerHeight - 100);
        const next: WindowBounds = {
          ...orig,
          x: Math.max(8, Math.min(maxX, orig.x + (ev.clientX - startX))),
          y: Math.max(8, Math.min(maxY, orig.y + (ev.clientY - startY))),
        };
        setBounds(next);
      };

      const onUp = () => {
        setIsDragging(false);
        persistBounds(boundsRef.current);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [id, onFocus, persistBounds]
  );

  const handleResizeStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      onFocus(id);
      e.currentTarget.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = boundsRef.current;

      const onMove = (ev: PointerEvent) => {
        const maxW = Math.max(minWidth, window.innerWidth - orig.x - 12);
        const maxH = Math.max(minHeight, window.innerHeight - orig.y - 72);
        const next: WindowBounds = {
          ...orig,
          w: Math.max(minWidth, Math.min(maxW, orig.w + (ev.clientX - startX))),
          h: Math.max(minHeight, Math.min(maxH, orig.h + (ev.clientY - startY))),
        };
        setBounds(next);
      };

      const onUp = () => {
        persistBounds(boundsRef.current);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [id, minHeight, minWidth, onFocus, persistBounds]
  );

  return (
    <section
      onPointerDown={() => onFocus(id)}
      style={{
        left: `${bounds.x}px`,
        top: `${bounds.y}px`,
        width: `${bounds.w}px`,
        height: `${bounds.h}px`,
        zIndex,
      }}
      className={`glass-win flex flex-col overflow-hidden rounded-[26px] border border-white/15 bg-[#141418]/72 p-4 backdrop-blur-2xl max-lg:!static max-lg:!h-auto max-lg:!w-full lg:absolute ${
        isDragging ? 'ring-1 ring-[#fa243c]/50 shadow-[0_32px_80px_rgba(250,36,60,0.2)]' : 'shadow-[0_24px_60px_rgba(0,0,0,0.6)]'
      } ${className}`}
    >
      <div
        onPointerDown={handleDragStart}
        className="mb-3 flex shrink-0 cursor-grab items-center justify-between gap-2 border-b border-white/10 pb-2 active:cursor-grabbing lg:touch-none"
      >
        <div className="flex min-w-0 items-center gap-2">
          <GripHorizontal className="hidden h-3.5 w-3.5 shrink-0 text-white/30 lg:block" />
          {headerLeft}
          {title && (
            <span className="truncate text-[11px] font-bold tracking-wider text-white/65 uppercase">
              {title}
            </span>
          )}
        </div>
        {headerRight}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>

      {/* Bottom-right resize handle (desktop) */}
      <div
        onPointerDown={handleResizeStart}
        title="Drag to resize"
        className="hidden cursor-nwse-resize lg:block"
      >
        <div className="absolute right-1.5 bottom-1.5 h-3 w-3 rounded-br-lg border-r-2 border-b-2 border-white/25 transition hover:border-[#fa243c]" />
      </div>
    </section>
  );
};

export default FloatingWindow;
