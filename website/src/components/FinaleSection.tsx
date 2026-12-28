import React, { useEffect, useRef, useState } from 'react';
import { RecursiveZoomFooter } from '@/components/RecursiveZoomFooter';
import { LINKS, RELEASE_META, emitGlobalHalt, emitGlobalResume } from '@/lib/links';

interface QuickCmd {
  id: string;
  label: string;
  spoken: string;
  step: string;
  result: string;
  guard: string;
}

const QUICK_CMDS: QuickCmd[] = [
  {
    id: 'safari',
    label: 'Open Safari',
    spoken: 'Open Safari and summarize this page',
    step: 'Launching Safari · Reading active tab',
    result: '3 key takeaways distilled',
    guard: 'Password fields masked',
  },
  {
    id: 'volume',
    label: 'Set volume',
    spoken: 'Play Nallaru Po and set volume to 50%',
    step: 'Adjusting macOS output · Media active',
    result: 'Volume set to 50%',
    guard: 'Reversible anytime',
  },
  {
    id: 'draft',
    label: 'Polish draft',
    spoken: 'Make this email warmer and clearer',
    step: 'Editing focused Mail draft in place',
    result: 'Draft polished · Paused before Send',
    guard: 'Asks before sending',
  },
];

export function FinaleSection() {
  const [selectedId, setSelectedId] = useState<string>('safari');
  const [halted, setHalted] = useState(false);
  const [escPress, setEscPress] = useState(0);
  const [iconTilt, setIconTilt] = useState({ rx: 0, ry: 0 });
  const pedestalRef = useRef<HTMLDivElement>(null);

  const active = QUICK_CMDS.find((c) => c.id === selectedId) ?? QUICK_CMDS[0];

  const triggerHalt = () => {
    emitGlobalHalt();
  };

  useEffect(() => {
    const onHalt = () => {
      setHalted(true);
      setEscPress(2);
      window.setTimeout(() => setEscPress(0), 260);
    };
    const onResume = () => setHalted(false);
    window.addEventListener('aeio:halt', onHalt);
    window.addEventListener('aeio:resume', onResume);
    return () => {
      window.removeEventListener('aeio:halt', onHalt);
      window.removeEventListener('aeio:resume', onResume);
    };
  }, []);

  const handlePedestalMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!pedestalRef.current) return;
    const r = pedestalRef.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    setIconTilt({ rx: -y * 12, ry: x * 12 });
  };

  return (
      /* SCULPTED CLOSING INVITATION PLATE */
      <section aria-label="Download Aeio" className="border-t border-[#ECE9E2] bg-white py-20 md:py-28">
        <div className="site-container px-5 sm:px-8 md:px-10">
          <div
            className="reveal-block relative overflow-hidden rounded-[24px] border border-[#E2DED5] px-6 py-10 sm:px-10 sm:py-12 md:px-14 md:py-16"
            style={{
              background:
                'radial-gradient(ellipse 75% 70% at 15% 12%, rgba(255,255,255,0.92) 0%, transparent 62%), radial-gradient(ellipse 58% 60% at 88% 88%, rgba(14,147,78,0.045) 0%, transparent 65%), #F6F4EF',
              boxShadow:
                '0 28px 64px -34px rgba(24,23,21,0.18), inset 0 1px 0 rgba(255,255,255,0.92)',
            }}
          >
            <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
              {/* Left — Tactile macOS App Icon Pedestal + Monumental CTA */}
              <div className="text-center lg:col-span-7 lg:text-left">
                <div
                  ref={pedestalRef}
                  onMouseMove={handlePedestalMove}
                  onMouseLeave={() => setIconTilt({ rx: 0, ry: 0 })}
                  className="mx-auto inline-flex items-center justify-center lg:mx-0"
                  style={{ perspective: '600px' }}
                >
                  <div
                    className="relative h-16 w-16 rounded-[16px] bg-white p-0.5 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] sm:h-[72px] sm:w-[72px] sm:rounded-[18px]"
                    style={{
                      transform: `rotateX(${iconTilt.rx.toFixed(1)}deg) rotateY(${iconTilt.ry.toFixed(1)}deg)`,
                      boxShadow:
                        '0 18px 34px -14px rgba(24,23,21,0.28), 0 4px 10px -4px rgba(24,23,21,0.12), inset 0 1px 0 rgba(255,255,255,0.95)',
                    }}
                  >
                    <img
                      src="/aeio-dock-icon.png"
                      alt="Aeio macOS app icon"
                      className="h-full w-full rounded-[14px] object-contain sm:rounded-[16px]"
                      draggable={false}
                    />
                  </div>
                </div>

                <h2
                  className="mt-6 text-[clamp(2.35rem,4.5vw,3.65rem)] font-medium leading-[1.03] tracking-[-0.036em] text-[#181715]"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  Bring Aeio to
                  <br />
                  your <em className="italic text-[#0A703B]">Mac.</em>
                </h2>

                <p className="mx-auto mt-4 max-w-[44ch] text-[15.5px] leading-[1.6] text-[#5E5A52] lg:mx-0">
                  Open source, local-first, and built for everyday macOS work — run offline with
                  Ollama or bring your own API keys.
                </p>

                <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row lg:justify-start">
                  <a
                    href={LINKS.dmg}
                    className="btn-primary inline-flex w-full items-center justify-center gap-2 rounded-[8px] px-6 py-3 text-[13.5px] font-medium sm:w-auto"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.96 6.32c.68-.83 1.14-1.98 1.01-3.12-.98.04-2.17.65-2.87 1.47-.62.72-1.17 1.9-1.02 3.01 1.1.09 2.21-.56 2.88-1.36" />
                    </svg>
                    <span>Download for macOS (.dmg)</span>
                  </a>
                  <a
                    href={LINKS.repo}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary inline-flex w-full items-center justify-center gap-1.5 rounded-[8px] px-5 py-3 text-[13.5px] font-medium sm:w-auto"
                  >
                    <span>Explore source</span>
                    <span aria-hidden="true" className="text-[#8A857C]">
                      ↗
                    </span>
                  </a>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 font-mono text-[10.5px] text-[#8A857C] tabular-nums lg:justify-start">
                  <span>{RELEASE_META.version} unsigned preview</span>
                  <span aria-hidden="true">·</span>
                  <span>{RELEASE_META.sizeLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>Intel (x64) &amp; Rosetta 2</span>
                  <span aria-hidden="true">·</span>
                  <a
                    href={LINKS.shaFile}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline decoration-[#CFCBC0] underline-offset-2 transition-colors hover:text-[#181715]"
                  >
                    SHA-256
                  </a>
                </div>
              </div>

              {/* Right — Interactive Live Mini-Notch Preview Card */}
              <div className="min-w-0 lg:col-span-5">
                <div
                  className="rounded-[16px] border border-[#E4E0D8] bg-white p-5 sm:p-6"
                  style={{ boxShadow: 'var(--shadow-window)' }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="eyebrow text-[10px]">Interactive preview</span>
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-[#5E5A52]">
                      <span
                        className={
                          halted
                            ? 'h-1.5 w-1.5 rounded-full bg-[#181715]'
                            : 'h-1.5 w-1.5 rounded-full bg-[#0E934E]'
                        }
                      />
                      <span>{halted ? 'Halted' : 'Ready'}</span>
                    </span>
                  </div>

                  {/* Slim simulated Aeio notch */}
                  <div className="mt-4 flex items-center gap-3 rounded-full border border-[#E6E2DA] bg-[#F6F4EF] px-3.5 py-2.5">
                    <img
                      src="/logo-mark.png"
                      alt=""
                      className="h-3.5 w-auto flex-shrink-0 object-contain"
                    />
                    <div className="flex h-3.5 flex-shrink-0 items-center gap-[2.5px]">
                      {[0.45, 0.9, 0.65, 1, 0.55].map((h, i) => (
                        <span
                          key={i}
                          className="block w-[2px] rounded-full transition-colors"
                          style={{
                            height: halted ? '3px' : `${Math.round(h * 13)}px`,
                            backgroundColor: halted ? '#8A857C' : '#0E934E',
                            animation: halted
                              ? 'none'
                              : `voicePulse 1.15s ease-in-out ${i * 110}ms infinite`,
                          }}
                        />
                      ))}
                    </div>
                    <span className="min-w-0 truncate text-[12.5px] text-[#181715]">
                      {halted ? 'Voice & queue cleared' : `“${active.spoken}”`}
                    </span>
                  </div>

                  {/* Result trace readout */}
                  <div
                    key={halted ? 'halted' : active.id}
                    className="mt-4 rounded-[12px] border border-[#ECE9E2] bg-[#FAF9F6] p-4"
                    style={{ animation: 'gentleFadeUp 200ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                  >
                    {halted ? (
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[13px] font-medium text-[#181715]">
                            Stopped immediately
                          </p>
                          <p className="mt-0.5 text-[12px] text-[#5E5A52]">
                            Queued actions cancelled via{' '}
                            <span className="whitespace-nowrap">Esc × 2</span>.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => emitGlobalResume()}
                          className="btn-secondary flex-shrink-0 cursor-pointer rounded-[6px] px-2.5 py-1 font-mono text-[10.5px]"
                        >
                          Resume
                        </button>
                      </div>
                    ) : (
                      <>
                        <p className="font-mono text-[10px] text-[#8A857C]">{active.step}</p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#181715]">
                            <svg
                              width="13"
                              height="13"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="#0A703B"
                              strokeWidth="2.4"
                              aria-hidden="true"
                            >
                              <path
                                d="M5 13l4 4L19 7"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                            <span>{active.result}</span>
                          </span>
                          <span className="font-mono text-[10px] text-[#0A703B]">
                            {active.guard}
                          </span>
                        </div>
                      </>
                    )}
                  </div>

                  {/* Selectable real everyday commands */}
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {QUICK_CMDS.map((cmd) => {
                      const isOn = !halted && cmd.id === active.id;
                      return (
                        <button
                          key={cmd.id}
                          type="button"
                          onClick={() => {
                            emitGlobalResume();
                            setSelectedId(cmd.id);
                          }}
                          className={
                            isOn
                              ? 'cursor-pointer rounded-[7px] bg-[#181715] px-3 py-1.5 text-[12px] font-medium text-white transition-colors'
                              : 'cursor-pointer rounded-[7px] border border-[#E6E2DA] bg-white px-3 py-1.5 text-[12px] text-[#5E5A52] transition-colors hover:bg-[#F6F4EF] hover:text-[#181715]'
                          }
                        >
                          {cmd.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Tactile Esc x 2 control row */}
                  <div className="mt-5 flex items-center justify-between gap-2 border-t border-[#ECE9E2] pt-4">
                    <span className="font-mono text-[10.5px] text-[#8A857C]">
                      Instant stop
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEscPress(1);
                          window.setTimeout(() => triggerHalt(), 120);
                        }}
                        className={`kbd-key-sm cursor-pointer transition-transform active:translate-y-px ${
                          escPress >= 1 ? 'translate-y-px bg-[#EFECE5]' : ''
                        }`}
                        aria-label="Test first Escape key"
                      >
                        esc
                      </button>
                      <span className="font-mono text-[10px] text-[#8A857C]">×</span>
                      <button
                        type="button"
                        onClick={triggerHalt}
                        className={`kbd-key-sm cursor-pointer transition-transform active:translate-y-px ${
                          escPress === 2 ? 'translate-y-px bg-[#EFECE5]' : ''
                        }`}
                        aria-label="Test second Escape key"
                      >
                        esc
                      </button>
                    </div>
                  </div>
                </div>
                <p className="mt-2.5 text-center font-mono text-[10px] text-[#8A857C]">
                  Simulated preview · Runs natively on macOS
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
  );
}

export function SiteFooter() {
  return (
      /* CLASSIC EDITORIAL FOOTER + MONUMENTAL EDGE-ANCHORED WORDMARK */
      <footer className="overflow-hidden border-t border-[#ECE9E2] bg-white">
        <div className="site-container px-5 pt-14 sm:px-8 md:px-10 md:pt-16">
          <div className="grid grid-cols-2 gap-x-8 gap-y-10 sm:grid-cols-12">
            {/* Brand column */}
            <div className="col-span-2 sm:col-span-5">
              <a href="#top" className="inline-flex items-center gap-2 text-[#181715] no-underline">
                <img src="/logo-mark.png" alt="Aeio" className="h-[17px] w-auto object-contain" />
                <span className="text-[16px] font-semibold tracking-[-0.025em]">aeio</span>
              </a>
              <p className="mt-3 max-w-[30ch] text-[13.5px] leading-[1.6] text-[#5E5A52]">
                Local-first desktop AI for macOS.
              </p>
            </div>

            {/* Product */}
            <div className="sm:col-span-2">
              <p className="eyebrow text-[10px]">Product</p>
              <ul className="mt-3.5 space-y-2.5 text-[13.5px] text-[#5E5A52]">
                <li>
                  <a href="#story" className="transition-colors hover:text-[#181715]">
                    How it works
                  </a>
                </li>
                <li>
                  <a href="#apps" className="transition-colors hover:text-[#181715]">
                    Everyday apps
                  </a>
                </li>
                <li>
                  <a href="#safety" className="transition-colors hover:text-[#181715]">
                    Privacy &amp; safety
                  </a>
                </li>
                <li>
                  <a href="#install" className="transition-colors hover:text-[#181715]">
                    Install
                  </a>
                </li>
                <li>
                  <a href="#faq" className="transition-colors hover:text-[#181715]">
                    FAQ
                  </a>
                </li>
              </ul>
            </div>

            {/* Release */}
            <div className="sm:col-span-3">
              <p className="eyebrow text-[10px]">Release &amp; Source</p>
              <ul className="mt-3.5 space-y-2.5 text-[13.5px] text-[#5E5A52]">
                <li>
                  <a href={LINKS.dmg} className="transition-colors hover:text-[#181715]">
                    Download .dmg ({RELEASE_META.sizeLabel})
                  </a>
                </li>
                <li>
                  <a
                    href={LINKS.release}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="transition-colors hover:text-[#181715]"
                  >
                    Release {RELEASE_META.version}
                  </a>
                </li>
                <li>
                  <a
                    href={LINKS.shaFile}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="transition-colors hover:text-[#181715]"
                  >
                    SHA256SUMS.txt
                  </a>
                </li>
                <li>
                  <a
                    href={LINKS.repo}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="transition-colors hover:text-[#181715]"
                  >
                    GitHub repository
                  </a>
                </li>
              </ul>
            </div>

            {/* Docs */}
            <div className="sm:col-span-2">
              <p className="eyebrow text-[10px]">Documentation</p>
              <ul className="mt-3.5 space-y-2.5 text-[13.5px] text-[#5E5A52]">
                <li>
                  <a
                    href={LINKS.readme}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="transition-colors hover:text-[#181715]"
                  >
                    README
                  </a>
                </li>
                <li>
                  <a
                    href={LINKS.capabilities}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="transition-colors hover:text-[#181715]"
                  >
                    Capabilities
                  </a>
                </li>
                <li>
                  <a
                    href={LINKS.releaseCheck}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="transition-colors hover:text-[#181715]"
                  >
                    Release Check
                  </a>
                </li>
                <li>
                  <a
                    href={LINKS.decisions}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="transition-colors hover:text-[#181715]"
                  >
                    Decisions
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-12 flex flex-col items-start justify-between gap-2 border-t border-[#E4E0D8] py-5 font-mono text-[11px] text-[#8A857C] sm:flex-row sm:items-center">
            <span>aeio · Open-source macOS desktop assistant</span>
            <span>Local-first by design · v0.1.0</span>
          </div>
        </div>

        {/* Seamless endless recursive Droste zoom wordmark */}
        <RecursiveZoomFooter />
      </footer>
  );
}
