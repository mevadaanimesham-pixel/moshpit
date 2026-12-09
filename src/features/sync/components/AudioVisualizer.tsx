import React, { useEffect, useRef } from 'react';

interface AudioVisualizerProps {
  isPlaying: boolean;
  getFrequencyBins: (target: Uint8Array<ArrayBuffer>) => boolean;
}

const BAR_COUNT = 28;
const CSS_WIDTH = 280;
const CSS_HEIGHT = 36;

function drawRoundedBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
    return;
  }
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  ctx.fill();
}

export const AudioVisualizer: React.FC<AudioVisualizerProps> = React.memo(({
  isPlaying,
  getFrequencyBins,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = CSS_WIDTH * dpr;
    canvas.height = CSS_HEIGHT * dpr;
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bins = new Uint8Array(new ArrayBuffer(32));
    let rafId = 0;

    const renderFrame = () => {
      ctx.clearRect(0, 0, CSS_WIDTH, CSS_HEIGHT);

      const active = isPlaying && getFrequencyBins(bins);
      const gap = 3;
      const barWidth = (CSS_WIDTH - gap * (BAR_COUNT - 1)) / BAR_COUNT;

      for (let i = 0; i < BAR_COUNT; i++) {
        const val = active ? bins[i % 24] / 255 : 0.06;
        const barH = Math.max(3, val * CSS_HEIGHT);
        const x = i * (barWidth + gap);
        const y = (CSS_HEIGHT - barH) / 2;

        ctx.fillStyle = active
          ? `rgba(250, 36, 60, ${0.45 + val * 0.55})`
          : 'rgba(255, 255, 255, 0.16)';
        drawRoundedBar(ctx, x, y, barWidth, barH, 99);
      }

      if (isPlaying) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, getFrequencyBins]);

  return (
    <canvas
      ref={canvasRef}
      width={CSS_WIDTH}
      height={CSS_HEIGHT}
      aria-hidden="true"
      className="h-9 w-full max-w-[280px]"
    />
  );
});

export default AudioVisualizer;
