import React, { useEffect, useRef, useState } from 'react';

interface HeroFilmStageProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  started: boolean;
  onStart: () => void;
  onReset: () => void;
}

export function HeroFilmStage({ videoRef, started, onStart, onReset }: HeroFilmStageProps) {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [scrollScale, setScrollScale] = useState(0.98);
  const [ended, setEnded] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setScrollScale(1);
      return;
    }

    let raf = 0;
    const update = () => {
      const el = wrapRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight || 900;
      const progress = Math.min(Math.max((vh - rect.top) / (vh * 0.85), 0), 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setScrollScale(0.97 + eased * 0.03);
    };

    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  useEffect(() => {
    if (!started) setEnded(false);
  }, [started]);

  const handlePlay = () => {
    setEnded(false);
    onStart();
  };

  const handleReplay = () => {
    const vid = videoRef.current;
    setEnded(false);
    if (vid) {
      vid.currentTime = 0;
      vid.play().catch(() => {
        // Controls remain accessible if autoplay is blocked
      });
    }
    onStart();
  };

  const handleClose = () => {
    const vid = videoRef.current;
    if (vid) {
      vid.pause();
      vid.currentTime = 0;
      vid.load();
    }
    setEnded(false);
    onReset();
  };

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((started && !ended) || !wrapRef.current) return;
    const r = wrapRef.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    setTilt({ rx: -y * 1.6, ry: x * 2.0 });
  };

  return (
    <div
      ref={wrapRef}
      onMouseMove={onMove}
      onMouseLeave={() => setTilt({ rx: 0, ry: 0 })}
      className="mx-auto max-w-[720px]"
      style={{ perspective: '1800px' }}
    >
      <div
        className="will-change-transform transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{
          transform:
            started && !ended
              ? 'scale(1)'
              : `scale(${scrollScale.toFixed(4)}) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg)`,
        }}
      >
        <div className="mb-shell">
          <div className="relative aspect-[1600/860] w-full overflow-hidden rounded-[10px] border border-black/15 bg-[#0A0B0B]">
            <video
              ref={videoRef}
              src="/aeio-launch-video.mp4"
              poster="/aeio-film-poster.jpg"
              controls={started && !ended}
              playsInline
              preload="metadata"
              onPlay={handlePlay}
              onEnded={() => setEnded(true)}
              className="h-full w-full object-cover"
            />

            {/* Quiet close/reset button while actively playing */}
            {started && !ended && (
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close video and return to preview frame"
                title="Close video"
                className="absolute right-3 top-3 z-20 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-black/50 text-white/90 backdrop-blur-md transition-all hover:scale-105 hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-[#0E934E]"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}

            {/* Clean Watch / Replay overlay over crisp poster */}
            {(!started || ended) && (
              <button
                type="button"
                onClick={ended ? handleReplay : handlePlay}
                aria-label={
                  ended
                    ? 'Replay the 48-second Aeio launch film'
                    : 'Play the 48-second Aeio launch film'
                }
                className="group absolute inset-0 flex cursor-pointer flex-col justify-end bg-gradient-to-t from-black/58 via-black/12 to-transparent p-3.5 text-left transition-colors hover:from-black/68 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0E934E] sm:p-6"
              >
                {ended && (
                  <img
                    src="/aeio-film-poster.jpg"
                    alt=""
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 -z-0 h-full w-full object-cover"
                  />
                )}
                <div className="relative z-10 flex w-full items-center justify-between gap-3">
                  <div className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/15 py-1.5 pl-1.5 pr-3.5 text-white backdrop-blur-xl transition-transform duration-200 group-hover:scale-[1.02] sm:gap-2.5 sm:pr-4">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#181715] sm:h-7 sm:w-7">
                      {ended ? (
                        <svg
                          width="11"
                          height="11"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                          <path d="M3 3v5h5" />
                        </svg>
                      ) : (
                        <svg
                          width="9"
                          height="9"
                          viewBox="0 0 24 24"
                          fill="currentColor"
                          className="ml-0.5"
                          aria-hidden="true"
                        >
                          <polygon points="6,4 20,12 6,20" />
                        </svg>
                      )}
                    </span>
                    <span className="text-[12px] font-medium tracking-[-0.01em] sm:text-[13px]">
                      {ended ? 'Replay film' : 'Watch film'}
                    </span>
                    <span className="font-mono text-[10.5px] text-white/75 tabular-nums">
                      0:48
                    </span>
                  </div>

                  <span className="hidden rounded-full border border-white/15 bg-black/35 px-2.5 py-1 font-mono text-[10px] text-white/80 backdrop-blur-md sm:inline-block">
                    {ended ? 'Finished' : '1080p · Sound on'}
                  </span>
                </div>
              </button>
            )}
          </div>
        </div>
        <div className="mb-chin" aria-hidden="true" />
      </div>
    </div>
  );
}
