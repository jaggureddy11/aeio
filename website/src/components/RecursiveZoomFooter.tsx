import { useEffect, useRef } from 'react';

interface Palette {
  bg: string;
  fg: string;
  line: string;
}

// Original Aeio theme cycle: Obsidian Ink -> Warm Alabaster Stone -> Botanical Emerald
const PALETTES: Palette[] = [
  { bg: '#181715', fg: '#F6F4EF', line: 'rgba(246, 244, 239, 0.28)' },
  { bg: '#F6F4EF', fg: '#181715', line: 'rgba(24, 23, 21, 0.16)' },
  { bg: '#0A703B', fg: '#F6F4EF', line: 'rgba(246, 244, 239, 0.28)' },
];

// Canonical geometry of wide heavy geometric sans "aeio" centered at (0, 0)
const O_CX = 270;
const O_RX_OUT = 136;
const O_RY_OUT = 104;
const O_RX_IN = 96;
const O_RY_IN = 66;
const RECURSE_R = 0.132;
const SUPER_N = 2.45;

// Exact Droste fixed point so each inner copy lands subpixel-identically on the outer copy
const FIXED_X = O_CX / (1 - RECURSE_R);
const FIXED_Y = 0;

// Smooth continuous exponential pace per level (seconds)
const LEVEL_SEC = 2.9;

function traceSuperellipse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  n: number,
  steps = 72,
  reverse = false,
) {
  for (let i = 0; i <= steps; i++) {
    const t = ((reverse ? steps - i : i) / steps) * Math.PI * 2;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    const x = cx + Math.sign(ct) * Math.pow(Math.abs(ct), 2 / n) * rx;
    const y = cy + Math.sign(st) * Math.pow(Math.abs(st), 2 / n) * ry;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawGlyphA(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  traceSuperellipse(ctx, -304, 0, 102, 104, SUPER_N, 56, false);
  traceSuperellipse(ctx, -304, 0, 62, 66, SUPER_N, 48, true);
  ctx.fill('evenodd');

  ctx.beginPath();
  ctx.roundRect(-240, -100, 44, 204, 6);
  ctx.fill();
}

function drawGlyphE(ctx: CanvasRenderingContext2D) {
  const cx = -61;
  const rxOut = 107;
  const ryOut = 104;
  const rxIn = 67;
  const ryIn = 66;

  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - rxOut - 10, -ryOut - 10, rxOut * 2 + 20, ryOut * 2 + 20);
  ctx.moveTo(cx + 8, 18);
  ctx.lineTo(cx + rxOut + 22, 18);
  ctx.lineTo(cx + rxOut + 22, 68);
  ctx.lineTo(cx + 8, 52);
  ctx.closePath();
  ctx.clip('evenodd');

  ctx.beginPath();
  traceSuperellipse(ctx, cx, 0, rxOut, ryOut, SUPER_N, 64, false);
  traceSuperellipse(ctx, cx, 0, rxIn, ryIn, SUPER_N, 52, true);
  ctx.fill('evenodd');
  ctx.restore();

  ctx.beginPath();
  ctx.roundRect(cx - rxOut + 4, -18, rxOut * 2 - 4, 36, 4);
  ctx.fill();
}

function drawGlyphI(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.roundRect(75, -100, 44, 204, 6);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(97, -142, 24, 0, Math.PI * 2);
  ctx.fill();
}

function drawGlyphOOuter(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  traceSuperellipse(ctx, O_CX, 0, O_RX_OUT, O_RY_OUT, SUPER_N, 72, false);
  traceSuperellipse(ctx, O_CX, 0, O_RX_IN, O_RY_IN, SUPER_N, 64, true);
  ctx.fill('evenodd');
}

function drawWord(ctx: CanvasRenderingContext2D, color: string) {
  ctx.fillStyle = color;
  drawGlyphA(ctx);
  drawGlyphE(ctx);
  drawGlyphI(ctx);
  drawGlyphOOuter(ctx);
}

interface SpeedLine {
  angle: number;
  lengthFrac: number;
  width: number;
  phase: number;
}

const SPEED_LINES: SpeedLine[] = Array.from({ length: 56 }, (_, idx) => ({
  angle: (idx / 56) * Math.PI * 2 + Math.sin(idx * 17.3) * 0.025,
  lengthFrac: 0.12 + ((idx * 53) % 100) / 420,
  width: idx % 4 === 0 ? 1.2 : 0.75,
  phase: (idx * 0.6180339) % 1,
}));

export function RecursiveZoomFooter() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let width = 1200;
    let height = 440;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    const renderFrame = (baseLevel: number, u: number, totalProgress: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const baseScale = Math.min(width / 1080, height / 420);
      const zoom = Math.pow(1 / RECURSE_R, u);

      const rootPal = PALETTES[((baseLevel % 3) + 3) % 3];
      ctx.fillStyle = rootPal.bg;
      ctx.fillRect(0, 0, width, height);

      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.scale(baseScale, baseScale);
      ctx.translate(FIXED_X, FIXED_Y);
      ctx.scale(zoom, zoom);
      ctx.translate(-FIXED_X, -FIXED_Y);

      const LEVELS_TO_DRAW = 5;
      for (let d = 0; d < LEVELS_TO_DRAW; d++) {
        const pal = PALETTES[((baseLevel + d) % 3 + 3) % 3];
        const nextPal = PALETTES[((baseLevel + d + 1) % 3 + 3) % 3];

        const approxWordPx = 812 * Math.pow(RECURSE_R, d) * zoom * baseScale;
        if (approxWordPx < 2.2) break;

        drawWord(ctx, pal.fg);

        ctx.save();
        ctx.beginPath();
        traceSuperellipse(ctx, O_CX, 0, O_RX_IN, O_RY_IN, SUPER_N, 64, false);
        ctx.clip();
        ctx.fillStyle = nextPal.bg;
        ctx.fillRect(O_CX - O_RX_IN - 4, -O_RY_IN - 4, O_RX_IN * 2 + 8, O_RY_IN * 2 + 8);

        ctx.translate(O_CX, 0);
        ctx.scale(RECURSE_R, RECURSE_R);
      }

      for (let d = 0; d < LEVELS_TO_DRAW; d++) {
        ctx.restore();
      }
      ctx.restore();

      // Continuous delicate radial motion lines streaming outward from the vanishing point
      const vpX = width / 2 + FIXED_X * baseScale;
      const vpY = height / 2 + FIXED_Y * baseScale;
      const maxDist = Math.hypot(Math.max(vpX, width - vpX), Math.max(vpY, height - vpY));
      const activePal = PALETTES[((baseLevel % 3) + 3) % 3];

      ctx.save();
      ctx.strokeStyle = activePal.line;
      ctx.lineCap = 'round';
      for (let i = 0; i < SPEED_LINES.length; i++) {
        const sl = SPEED_LINES[i];
        const t = (sl.phase + totalProgress * 0.9) % 1;
        // Exponential radial drift matching camera depth
        const r1 = (0.06 + Math.pow(t, 1.8) * 0.92) * maxDist;
        const r2 = r1 + sl.lengthFrac * (0.28 + t * 0.95) * maxDist * 0.44;
        const cos = Math.cos(sl.angle);
        const sin = Math.sin(sl.angle);
        ctx.globalAlpha = Math.sin(Math.PI * t) * 0.72;
        ctx.lineWidth = sl.width;
        ctx.beginPath();
        ctx.moveTo(vpX + cos * r1, vpY + sin * r1);
        ctx.lineTo(vpX + cos * r2, vpY + sin * r2);
        ctx.stroke();
      }
      ctx.restore();
    };

    if (prefersReduced) {
      renderFrame(0, 0, 0);
      return () => ro.disconnect();
    }

    const startNow = performance.now();
    let raf = 0;
    let visible = true;

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.01 },
    );
    io.observe(wrap);

    const win = window as unknown as { __aeioZoomSeek?: (tSec: number) => void };
    win.__aeioZoomSeek = (tSec: number) => {
      const p = tSec / LEVEL_SEC;
      renderFrame(Math.floor(p), p - Math.floor(p), p);
    };

    const tick = (now: number) => {
      if (visible) {
        const p = ((now - startNow) / 1000) / LEVEL_SEC;
        const level = Math.floor(p);
        const u = p - level;
        renderFrame(level, u, p);
      }
      raf = requestAnimationFrame(tick);
    };

    renderFrame(0, 0, 0);
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      delete win.__aeioZoomSeek;
    };
  }, []);

  return (
    <div
      ref={wrapRef}
      aria-hidden="true"
      className="relative h-[280px] w-full overflow-hidden border-t border-[#E6E2DA] bg-[#181715] sm:h-[360px] md:h-[440px]"
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
