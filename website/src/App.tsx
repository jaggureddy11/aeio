import { useEffect, useRef, useState } from 'react';
import MacOSDock from '@/components/ui/mac-os-dock';
import { ScrollStory, type StorySection } from '@/components/ui/landing-page';
import {
  MailRewriteDemo,
  SafetyControlDemo,
  ScreenSummaryDemo,
  VoiceDemo,
} from '@/components/FauxWindowDemos';
import { InstallSection } from '@/components/InstallSection';
import { Navbar } from '@/components/Navbar';
import { HeroFilmStage } from '@/components/HeroFilmStage';
import { AppleSafetyShowcase } from '@/components/AppleSafetyShowcase';
import { CommandThreadBand } from '@/components/CommandThreadBand';
import { FinaleSection, SiteFooter } from '@/components/FinaleSection';
import { FaqSection } from '@/components/FaqSection';
import { DOCK_APPS } from '@/data/dockApps';
import { LINKS, emitGlobalHalt } from '@/lib/links';

const STORY_SECTIONS: StorySection[] = [
  {
    id: 'voice',
    eyebrow: 'Voice',
    title: 'Just ask out loud.',
    description:
      'Speak naturally from anywhere on your Mac — or type quietly when you prefer. Voice and chat share one live session across the main window and the notch.',
    commandExample: 'Play Nallaru Po and set volume to 50%',
    points: [
      'Opens installed apps by spoken name (“settings” opens System Settings).',
      'Live microphone transcription tuned for natural everyday speech.',
      'Interrupt anytime by speaking, moving your mouse, or pressing Esc twice.',
    ],
    visual: <VoiceDemo />,
  },
  {
    id: 'screen',
    eyebrow: 'Screen',
    title: 'Reads whatever is open.',
    description:
      'Press Cmd+Shift+O to inspect the display you are actively using. Aeio reads the real page or document in front of you and distills it into clear, usable notes.',
    commandExample: 'Summarize the best spots on this page',
    points: [
      'Targets your active display, not only the primary screen.',
      'Combines macOS accessibility controls with visual context.',
      'Checks the expected region right near the target before reporting done.',
    ],
    visual: <ScreenSummaryDemo />,
  },
  {
    id: 'writing',
    eyebrow: 'Writing',
    title: 'Polishes messy drafts in place.',
    description:
      'Highlight rough thoughts inside Mail, Notes, or any editor, say how you want them changed, and watch the draft clean up right where you wrote it.',
    commandExample: 'Make this warm and clear',
    points: [
      'Works directly inside your focused window — zero tab switching.',
      'Reversible via the built-in undo stack (“undo that”).',
      'Fills simple web forms and pauses before anything irreversible.',
    ],
    visual: <MailRewriteDemo />,
  },
  {
    id: 'control',
    eyebrow: 'Control',
    title: 'Private by default. Stops on command.',
    description:
      'Every frame is masked before leaving your Mac, and every outward action pauses behind a clear confirmation prompt — even when triggered by coordinates or Enter.',
    commandExample: 'Confirm booking at Olive & Pine?',
    points: [
      'Blacks out password fields and floating OTP banners across visible windows.',
      'Hard-blocks 1Password, Keychain, Terminal, and System Settings from input.',
      'Moving your mouse or pressing Esc twice halts actions immediately.',
    ],
    visual: <SafetyControlDemo />,
  },
];

export default function App() {
  const [activeAppId, setActiveAppId] = useState<string>('safari');
  const [openApps, setOpenApps] = useState<string[]>(['aeio', 'finder', 'safari', 'mail']);
  const [videoStarted, setVideoStarted] = useState(false);
  const [showMobileBar, setShowMobileBar] = useState(false);
  const [escNotice, setEscNotice] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastEscRef = useRef<number>(0);

  const activeApp = DOCK_APPS.find((a) => a.id === activeAppId) ?? DOCK_APPS[0];

  const handleDockClick = (appId: string) => {
    setActiveAppId(appId);
    setOpenApps((prev) => (prev.includes(appId) ? prev : [...prev, appId]));
  };

  const startHeroVideo = () => {
    setVideoStarted(true);
    const vid = videoRef.current;
    if (!vid) return;
    vid.play().catch(() => {
      // Controls remain visible if autoplay is restricted
    });
  };

  useEffect(() => {
    const els = document.querySelectorAll('.reveal-block');
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' },
    );
    els.forEach((el) => io.observe(el));

    const onScrollBar = () => {
      const installEl = document.getElementById('install');
      const installNear = installEl
        ? installEl.getBoundingClientRect().top < window.innerHeight * 0.85
        : false;
      setShowMobileBar(window.scrollY > 520 && !installNear);
    };

    let noticeTimer: number | undefined;
    const showToast = () => {
      setEscNotice(true);
      window.clearTimeout(noticeTimer);
      noticeTimer = window.setTimeout(() => setEscNotice(false), 2600);
    };
    const onGlobalEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const now = Date.now();
      if (now - lastEscRef.current < 550) {
        emitGlobalHalt();
        lastEscRef.current = 0;
      } else {
        lastEscRef.current = now;
      }
    };

    window.addEventListener('scroll', onScrollBar, { passive: true });
    window.addEventListener('keydown', onGlobalEsc);
    window.addEventListener('aeio:halt', showToast);
    onScrollBar();

    return () => {
      io.disconnect();
      window.clearTimeout(noticeTimer);
      window.removeEventListener('scroll', onScrollBar);
      window.removeEventListener('keydown', onGlobalEsc);
      window.removeEventListener('aeio:halt', showToast);
    };
  }, []);

  return (
    <div className="min-h-screen overflow-x-clip bg-white text-[#181715]">
      <div aria-hidden="true" className="paper-grain" />

      <Navbar />

      {/* Quiet global feedback toast when user double-taps Escape */}
      <div
        role="status"
        aria-live="polite"
        className={[
          'pointer-events-none fixed left-1/2 top-16 z-50 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-[#DDD9CE] bg-white px-4 py-2 font-mono text-[11.5px] text-[#181715] transition-all duration-200',
          escNotice ? 'translate-y-0 opacity-100' : '-translate-y-2 opacity-0',
        ].join(' ')}
        style={{ boxShadow: '0 14px 36px -14px rgba(24,23,21,0.22)' }}
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[#181715]" />
        <span>Halted — voice &amp; queued actions cleared</span>
      </div>

      <main id="top">
        {/* HERO — Calm, classic proportions: headline, CTA, and complete MacBook above the fold */}
        <section className="hero-ambient relative overflow-hidden bg-white">
          <div className="site-container px-5 pb-14 pt-9 sm:px-8 md:px-10 md:pb-16 md:pt-11">
            <div className="mx-auto max-w-2xl text-center">
              <h1
                className="text-[clamp(2.85rem,5.4vw,4.55rem)] font-medium leading-[1.02] tracking-[-0.036em] text-[#181715]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                Ask your Mac.
                <br />
                Watch it <em className="italic text-[#0A703B]">happen.</em>
              </h1>

              <p className="mx-auto mt-4 max-w-[52ch] text-[15.5px] leading-[1.6] text-[#5E5A52] md:text-[17px]">
                A local-first assistant that listens by voice, reads your active screen, and handles
                everyday work across Safari, Mail, Music, and Notes — while keeping passwords out of
                reach.
              </p>

              <div className="mt-6 flex flex-col items-center justify-center gap-3.5 sm:flex-row">
                <a
                  href={LINKS.dmg}
                  className="btn-primary inline-flex w-full items-center justify-center gap-2 rounded-[8px] px-6 py-2.5 text-[13.5px] font-medium sm:w-auto"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.96 6.32c.68-.83 1.14-1.98 1.01-3.12-.98.04-2.17.65-2.87 1.47-.62.72-1.17 1.9-1.02 3.01 1.1.09 2.21-.56 2.88-1.36" />
                  </svg>
                  <span>Download for macOS (.dmg)</span>
                </a>

                <a
                  href={LINKS.release}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[13.5px] font-medium text-[#5E5A52] underline decoration-[#CFCBC0] underline-offset-4 transition-colors hover:text-[#181715] hover:decoration-[#181715]"
                >
                  Release notes &amp; SHA-256
                </a>
              </div>

              <p className="mt-3.5 font-mono text-[11px] text-[#8A857C] tabular-nums">
                87 MB · Intel (x64) &amp; Apple Silicon via Rosetta 2 · Offline Ollama or BYOK
              </p>
            </div>

            <div className="mt-8 md:mt-9">
              <HeroFilmStage
                videoRef={videoRef}
                started={videoStarted}
                onStart={startHeroVideo}
                onReset={() => setVideoStarted(false)}
              />
            </div>
          </div>
        </section>

        {/* INTERWOVEN SILK RIBBON BAND */}
        <CommandThreadBand />

        {/* SCROLL STORY — Gallery-mat narrative */}
        <section id="story" className="relative scroll-mt-20 bg-white">
          <div className="site-container px-5 pt-16 sm:px-8 md:px-10 md:pt-20">
            <p className="eyebrow">How it works</p>
            <h2
              className="mt-3 max-w-2xl text-[clamp(2.1rem,3.6vw,3rem)] font-medium leading-[1.08] tracking-[-0.032em] text-[#181715]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              One conversation across your everyday Mac apps.
            </h2>
          </div>
          <ScrollStory sections={STORY_SECTIONS} />
        </section>

        {/* SUNLIT MACOS DESKTOP STAGE + ORIGINAL-ICON DOCK */}
        <section id="apps" className="relative scroll-mt-20 overflow-x-clip bg-white">
          <div className="site-container px-5 py-24 sm:px-8 md:px-10 md:py-28">
            <div className="reveal-block mx-auto max-w-2xl text-center">
              <p className="eyebrow">Everyday apps</p>
              <h2
                className="mt-3 text-[clamp(2.1rem,3.6vw,3rem)] font-medium leading-[1.08] tracking-[-0.032em] text-[#181715]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                Click any icon on the Dock.
              </h2>
              <p className="mx-auto mt-3.5 max-w-lg text-[16px] leading-[1.6] text-[#5E5A52]">
                Hover to magnify. Open any installed app by spoken name — no allowlist setup toggles
                required.
              </p>
            </div>

            <div className="macos-stage reveal-block relative mt-12 overflow-hidden rounded-[24px] border border-[#2A2A2D] md:mt-14">
              {/* Authentic translucent dark macOS menu bar */}
              <div className="macos-menubar flex h-8 items-center justify-between px-4 text-[11.5px] font-medium text-white/95">
                <div className="flex items-center gap-4">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.96 6.32c.68-.83 1.14-1.98 1.01-3.12-.98.04-2.17.65-2.87 1.47-.62.72-1.17 1.9-1.02 3.01 1.1.09 2.21-.56 2.88-1.36" />
                  </svg>
                  <span className="font-semibold text-white">{activeApp.name}</span>
                  <span className="hidden text-white/80 sm:inline">File</span>
                  <span className="hidden text-white/80 sm:inline">Edit</span>
                  <span className="hidden text-white/80 sm:inline">View</span>
                  <span className="hidden text-white/80 sm:inline">Window</span>
                </div>
                <div className="flex items-center gap-3 text-white/90">
                  {/* Bluetooth symbol */}
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M7 7l10 10-5 5V2l5 5L7 17" />
                  </svg>
                  {/* Wi-Fi symbol */}
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2 8.8a15 15 0 0 1 20 0" />
                    <path d="M5.5 12.6a10 10 0 0 1 13 0" />
                    <path d="M9 16.4a5 5 0 0 1 6 0" />
                    <circle cx="12" cy="19.5" r="0.9" fill="currentColor" stroke="none" />
                  </svg>
                  <span className="font-mono text-[10.5px] text-white/90 tabular-nums">9:41 AM</span>
                </div>
              </div>

              <div className="px-4 pb-8 pt-10 sm:px-8 md:pb-10 md:pt-14">
                {/* Clean Quick-Look popover without SaaS badge clutter */}
                <div className="mx-auto max-w-xl">
                  <div
                    key={activeApp.id}
                    className="rounded-[14px] border border-white/70 bg-white/94 p-6 md:p-7"
                    style={{
                      animation: 'gentleFadeUp 220ms cubic-bezier(0.22, 1, 0.36, 1)',
                      WebkitBackdropFilter: 'blur(24px) saturate(160%)',
                      backdropFilter: 'blur(24px) saturate(160%)',
                      boxShadow: '0 28px 60px -20px rgba(0, 0, 0, 0.52), 0 6px 18px -6px rgba(0, 0, 0, 0.28)',
                    }}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-center gap-3.5">
                        <img
                          src={activeApp.icon}
                          alt={activeApp.name}
                          loading="lazy"
                          decoding="async"
                          className="h-12 w-12 object-contain"
                        />
                        <div>
                          <h3 className="text-[19px] font-medium tracking-[-0.02em] text-[#181715]">
                            {activeApp.name}
                          </h3>
                          <p className="eyebrow mt-0.5 text-[10px]">{activeApp.category}</p>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-[#0A703B]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#0E934E]" />
                        {activeApp.guardNote}
                      </span>
                    </div>

                    <p className="mt-4 text-[14.5px] leading-[1.62] text-[#5E5A52]">
                      {activeApp.description}
                    </p>

                    <div className="mt-4 flex items-center gap-3 rounded-[9px] border border-[#ECE9E2] bg-[#F6F4EF] px-4 py-2.5 text-[13.5px] text-[#181715]">
                      <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#8A857C]">
                        Say
                      </span>
                      <span style={{ fontFamily: 'var(--font-serif)', fontStyle: 'italic' }} className="text-[15px]">
                        “{activeApp.spokenExample}”
                      </span>
                    </div>
                  </div>
                </div>

                {/* Live cosine-magnification macOS Dock with original icons */}
                <div className="mt-8 flex justify-center overflow-visible pb-2 pt-10">
                  <MacOSDock
                    apps={DOCK_APPS}
                    onAppClick={handleDockClick}
                    openApps={openApps}
                    activeAppId={activeAppId}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* UNIFIED ALABASTER SAFETY GALLERY & ALIGNED COMPARISON LEDGER */}
        <AppleSafetyShowcase />

        {/* INSTALL */}
        <InstallSection />

        {/* INTERACTIVE EDITORIAL FAQ */}
        <FaqSection />

        {/* SCULPTED CLOSING INVITATION PLATE */}
        <FinaleSection />
      </main>

      <SiteFooter />

      {/* Subtle floating mobile download bar */}
      <div
        aria-hidden={!showMobileBar}
        className={[
          'fixed inset-x-4 bottom-4 z-30 flex items-center justify-between gap-3 rounded-[14px] border border-[#DFDCD3] bg-white/94 py-2 pl-4 pr-2 backdrop-blur-xl transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] sm:hidden',
          showMobileBar
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none translate-y-6 opacity-0',
        ].join(' ')}
        style={{
          boxShadow: '0 16px 36px -14px rgba(24,23,21,0.2), inset 0 1px 0 rgba(255,255,255,0.9)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <img src="/logo-mark.png" alt="" className="h-4 w-auto object-contain" />
          <span className="truncate text-[13px] font-medium text-[#181715]">aeio for macOS</span>
        </div>
        <a
          href={LINKS.dmg}
          className="btn-primary flex-shrink-0 rounded-[8px] px-4 py-1.5 text-[12px] font-medium"
        >
          Get .dmg
        </a>
      </div>
    </div>
  );
}
