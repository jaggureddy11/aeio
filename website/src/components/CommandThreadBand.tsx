import { useEffect, useMemo, useRef } from 'react';

const PRIMARY_PHRASES = [
  '“Open Safari and summarize this page”',
  '“Set volume to 50%”',
  '“Make this email warmer and clearer”',
  '“What is in my Downloads folder?”',
  '“Play Nallaru Po”',
  '“Open Settings”',
  '“Undo that”',
  '“Save these notes locally”',
];

const SECONDARY_LABELS = [
  'Voice Control',
  'Cmd+Shift+O',
  'Reads your screen',
  'Rewrites in place',
  'Pauses before send',
  'Masks passwords',
  'Local SQLite memory',
  'Esc × 2 instant stop',
];

function buildSineWavePath(width: number, cy: number, amplitude: number, period: number, phase = 0): string {
  const step = 18;
  const pts: string[] = [];
  for (let x = -period; x <= width + period; x += step) {
    const y = cy + Math.sin((x / period) * Math.PI * 2 + phase) * amplitude;
    pts.push(`${x === -period ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(2)}`);
  }
  return pts.join(' ');
}

export function CommandThreadBand() {
  const tpPrimaryRef = useRef<SVGTextPathElement>(null);
  const tpSecondaryRef = useRef<SVGTextPathElement>(null);
  const pathPrimaryRef = useRef<SVGPathElement>(null);
  const pathSecondaryRef = useRef<SVGPathElement>(null);

  // Two interlocking graceful sine ribbons across a wide 1920px stage
  const primaryD = useMemo(() => buildSineWavePath(1920, 112, 36, 980, 0), []);
  const secondaryD = useMemo(() => buildSineWavePath(1920, 112, 31, 980, Math.PI * 0.94), []);

  useEffect(() => {
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const tp1 = tpPrimaryRef.current;
    const tp2 = tpSecondaryRef.current;
    const p1 = pathPrimaryRef.current;
    const p2 = pathSecondaryRef.current;
    if (!tp1 || !tp2 || !p1 || !p2) return;

    const total1 = Math.max(1, tp1.getComputedTextLength());
    const total2 = Math.max(1, tp2.getComputedTextLength());
    const unit1 = total1 / 3;
    const unit2 = total2 / 3;

    let off1 = -unit1 * 0.5;
    let off2 = -unit2 * 1.1;
    let last = performance.now();
    let raf = 0;
    let visible = true;

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.01 },
    );
    io.observe(p1.ownerSVGElement ?? p1);

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      if (visible) {
        off1 -= 46 * dt;
        if (off1 <= -unit1 * 1.5) off1 += unit1;

        off2 += 30 * dt;
        if (off2 >= -unit2 * 0.25) off2 -= unit2;

        tp1.setAttribute('startOffset', `${off1.toFixed(2)}px`);
        tp2.setAttribute('startOffset', `${off2.toFixed(2)}px`);
      }

      raf = requestAnimationFrame(tick);
    };

    tp1.setAttribute('startOffset', `${off1.toFixed(2)}px`);
    tp2.setAttribute('startOffset', `${off2.toFixed(2)}px`);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, []);

  const primaryChunk = PRIMARY_PHRASES.map((p) => `${p}   ●   `).join('');
  const secondaryChunk = SECONDARY_LABELS.map((l) => `${l.toUpperCase()}   ·   `).join('');

  return (
    <section
      aria-label="Example spoken commands"
      className="relative overflow-hidden bg-white py-4 sm:py-6"
    >
      <p className="sr-only">
        Example commands: {PRIMARY_PHRASES.join(', ')}.
      </p>

      {/* Soft edge fades blending seamlessly into plain white */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 z-10 w-16 sm:w-28"
        style={{ background: 'linear-gradient(90deg, #FFFFFF 0%, rgba(255,255,255,0) 100%)' }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 z-10 w-16 sm:w-28"
        style={{ background: 'linear-gradient(270deg, #FFFFFF 0%, rgba(255,255,255,0) 100%)' }}
      />

      <svg
        aria-hidden="true"
        viewBox="0 0 1920 224"
        preserveAspectRatio="xMidYMid slice"
        className="block h-[130px] w-full sm:h-[184px] md:h-[212px]"
      >
        <defs>
          <path id="aeio-ribbon-primary" ref={pathPrimaryRef} d={primaryD} />
          <path id="aeio-ribbon-secondary" ref={pathSecondaryRef} d={secondaryD} />
          <filter id="ribbonShadow" x="-5%" y="-25%" width="110%" height="160%">
            <feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#181715" floodOpacity="0.09" />
          </filter>
        </defs>

        {/* Secondary warm alabaster silk ribbon behind */}
        <g>
          <path
            d={secondaryD}
            fill="none"
            stroke="#DAD6CB"
            strokeWidth="34"
            strokeLinecap="round"
          />
          <path
            d={secondaryD}
            fill="none"
            stroke="#EFECE5"
            strokeWidth="32"
            strokeLinecap="round"
          />
          <text
            fill="#5E5A52"
            fontSize="11"
            fontWeight="500"
            letterSpacing="0.14em"
            style={{ fontFamily: 'var(--font-mono)' }}
            dominantBaseline="central"
          >
            <textPath ref={tpSecondaryRef} href="#aeio-ribbon-secondary">
              {secondaryChunk}
              {secondaryChunk}
              {secondaryChunk}
            </textPath>
          </text>
        </g>

        {/* Primary sculpted obsidian ribbon in front */}
        <g filter="url(#ribbonShadow)">
          <path
            d={primaryD}
            fill="none"
            stroke="#181715"
            strokeWidth="43"
            strokeLinecap="round"
          />
          <path
            d={primaryD}
            fill="none"
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="39"
            strokeLinecap="round"
          />
          <path
            d={primaryD}
            fill="none"
            stroke="#181715"
            strokeWidth="37"
            strokeLinecap="round"
          />
          <text
            fill="#F6F4EF"
            fontSize="18"
            fontStyle="italic"
            fontWeight="400"
            letterSpacing="-0.005em"
            style={{ fontFamily: 'var(--font-serif)' }}
            dominantBaseline="central"
          >
            <textPath ref={tpPrimaryRef} href="#aeio-ribbon-primary">
              {primaryChunk.split('●').map((seg, i, arr) => (
                <tspan key={i}>
                  {seg}
                  {i < arr.length - 1 && (
                    <tspan fill="#10A357" fontStyle="normal" fontSize="10">
                      ●
                    </tspan>
                  )}
                </tspan>
              ))}
              {primaryChunk.split('●').map((seg, i, arr) => (
                <tspan key={`b-${i}`}>
                  {seg}
                  {i < arr.length - 1 && (
                    <tspan fill="#10A357" fontStyle="normal" fontSize="10">
                      ●
                    </tspan>
                  )}
                </tspan>
              ))}
              {primaryChunk.split('●').map((seg, i, arr) => (
                <tspan key={`c-${i}`}>
                  {seg}
                  {i < arr.length - 1 && (
                    <tspan fill="#10A357" fontStyle="normal" fontSize="10">
                      ●
                    </tspan>
                  )}
                </tspan>
              ))}
            </textPath>
          </text>
        </g>
      </svg>
    </section>
  );
}
