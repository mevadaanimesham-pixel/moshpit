import React, { useEffect, useRef } from 'react';

interface ReactiveMeshCanvasProps {
  isPlaying: boolean;
  getFrequencyBins: (target: Uint8Array<ArrayBuffer>) => boolean;
}

export const ReactiveMeshCanvas: React.FC<ReactiveMeshCanvasProps> = React.memo(({
  isPlaying,
  getFrequencyBins,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    const bins = new Uint8Array(new ArrayBuffer(32));
    let rafId = 0;
    let t = 0;

    const render = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      let bassEnergy = 0;
      if (isPlaying && getFrequencyBins(bins)) {
        bassEnergy = (bins[0] + bins[1] + bins[2] + bins[3]) / (4 * 255);
      }

      t += isPlaying ? 0.014 + bassEnergy * 0.012 : 0.003;
      const scale = isPlaying ? 0.88 + bassEnergy * 0.24 : 0.72;

      const orbs = [
        {
          x: w * (0.28 + Math.sin(t * 0.7) * 0.08),
          y: h * (0.3 + Math.cos(t * 0.6) * 0.08),
          r: w * 0.36 * scale,
          c: `rgba(250, 36, 60, ${isPlaying ? 0.26 + bassEnergy * 0.14 : 0.16})`,
        },
        {
          x: w * (0.72 + Math.cos(t * 0.5) * 0.09),
          y: h * (0.62 + Math.sin(t * 0.8) * 0.08),
          r: w * 0.34 * scale,
          c: `rgba(190, 24, 93, ${isPlaying ? 0.2 + bassEnergy * 0.1 : 0.12})`,
        },
        {
          x: w * (0.5 + Math.sin(t * 0.4) * 0.06),
          y: h * (0.85 + Math.cos(t * 0.5) * 0.05),
          r: w * 0.3 * scale,
          c: 'rgba(59, 130, 246, 0.12)',
        },
      ];

      for (const o of orbs) {
        const grad = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r);
        grad.addColorStop(0, o.c);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, getFrequencyBins]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 h-full w-full"
    />
  );
});

export default ReactiveMeshCanvas;
