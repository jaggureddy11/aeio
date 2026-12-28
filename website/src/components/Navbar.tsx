import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { cn } from '@/lib/utils';
import { LINKS } from '@/lib/links';

const NAV_ITEMS = [
  { id: 'story', label: 'How it works' },
  { id: 'apps', label: 'Apps' },
  { id: 'safety', label: 'Safety' },
  { id: 'install', label: 'Install' },
  { id: 'faq', label: 'FAQ' },
];

export function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [activeId, setActiveId] = useState<string>('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [glint, setGlint] = useState<{ x: number; opacity: number }>({ x: 50, opacity: 0 });
  const [pill, setPill] = useState<{ left: number; width: number; visible: boolean }>({
    left: 0,
    width: 0,
    visible: false,
  });

  const navRef = useRef<HTMLElement>(null);
  const linkRefs = useRef<Record<string, HTMLAnchorElement | null>>({});

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 36);
      const mid = window.innerHeight * 0.36;
      let current = '';
      for (const item of NAV_ITEMS) {
        const el = document.getElementById(item.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= mid && rect.bottom >= 140) {
          current = item.id;
        }
      }
      setActiveId(current);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('keydown', onKey);
    onScroll();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // Measure gliding liquid crystal indicator position cleanly whenever active tab or layout shifts
  useLayoutEffect(() => {
    const updatePill = () => {
      const container = navRef.current;
      const activeEl = activeId ? linkRefs.current[activeId] : null;
      if (!container || !activeEl) {
        setPill((prev) => ({ ...prev, visible: false }));
        return;
      }
      const cRect = container.getBoundingClientRect();
      const aRect = activeEl.getBoundingClientRect();
      setPill({
        left: aRect.left - cRect.left,
        width: aRect.width,
        visible: true,
      });
    };

    updatePill();
    window.addEventListener('resize', updatePill);
    return () => window.removeEventListener('resize', updatePill);
  }, [activeId, scrolled]);

  const handleCapsuleMove = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xPct = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
    setGlint({ x: xPct, opacity: 1 });
  };

  return (
    <header className="sticky top-0 z-40 px-3 pt-2.5 sm:px-5 sm:pt-3">
      <div className="relative mx-auto w-full">
        <div
          onMouseMove={handleCapsuleMove}
          onMouseLeave={() => setGlint((prev) => ({ ...prev, opacity: 0 }))}
          className={cn(
            'relative mx-auto flex items-center justify-between rounded-full transition-[max-width,height,padding,box-shadow,background] duration-400 ease-[cubic-bezier(0.22,1,0.36,1)]',
            scrolled
              ? 'liquid-glass-strong h-[50px] max-w-[820px] pl-4 pr-1.5 sm:pl-5 sm:pr-1.5'
              : 'liquid-glass h-[54px] max-w-[1120px] pl-4 pr-2 sm:pl-6 sm:pr-2',
          )}
        >
        {/* Subtle cursor-tracking optical specular sheen inside the rounded lens */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-full"
        >
          <span
            className="absolute inset-y-0 w-44 -translate-x-1/2 transition-opacity duration-300"
            style={{
              left: `${glint.x}%`,
              opacity: glint.opacity * 0.75,
              background:
                'radial-gradient(ellipse 60% 100% at 50% 0%, rgba(255,255,255,0.72) 0%, rgba(255,255,255,0) 76%)',
            }}
          />
          {/* Top meniscus refraction gleam */}
          <span
            className="absolute inset-x-6 top-0 h-px"
            style={{
              background:
                'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.95) 50%, rgba(255,255,255,0) 100%)',
            }}
          />
        </span>

        {/* Brand mark */}
        <a
          href="#top"
          onClick={() => setMenuOpen(false)}
          className="relative z-10 flex items-center gap-2 rounded-full pr-1 text-[#181715] no-underline"
        >
          <img src="/logo-mark.png" alt="Aeio logo" className="h-[16px] w-auto object-contain" />
          <span className="text-[15.5px] font-semibold tracking-[-0.028em]">aeio</span>
        </a>

        {/* Centered navigation with gliding liquid crystal active pill */}
        <nav
          ref={navRef}
          aria-label="Primary"
          className="relative z-10 hidden items-center rounded-full p-0.5 text-[13px] md:flex"
        >
          <span
            aria-hidden="true"
            className="liquid-pill-indicator pointer-events-none absolute bottom-0.5 top-0.5 rounded-full transition-[transform,width,opacity] duration-320 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              width: `${pill.width}px`,
              transform: `translateX(${pill.left}px)`,
              opacity: pill.visible ? 1 : 0,
            }}
          />
          {NAV_ITEMS.map((item) => {
            const active = activeId === item.id;
            return (
              <a
                key={item.id}
                ref={(el) => {
                  linkRefs.current[item.id] = el;
                }}
                href={`#${item.id}`}
                className={cn(
                  'relative z-10 whitespace-nowrap rounded-full px-3.5 py-1.5 transition-colors duration-200',
                  active ? 'font-medium text-[#181715]' : 'text-[#5E5A52] hover:text-[#181715]',
                )}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Concentric right actions */}
        <div className="relative z-10 flex items-center gap-1.5 sm:gap-2">
          <a
            href={LINKS.repo}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub repository"
            title="GitHub"
            className={cn(
              'hidden h-[38px] w-[38px] items-center justify-center rounded-full text-[#5E5A52] transition-all duration-200 hover:bg-black/[0.05] hover:text-[#181715] md:inline-flex',
              scrolled && 'md:hidden lg:inline-flex',
            )}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.385-1.335-1.755-1.335-1.755-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
            </svg>
          </a>
          <a
            href={LINKS.dmg}
            className={cn(
              'liquid-cta inline-flex items-center justify-center whitespace-nowrap rounded-full text-[12.5px] font-medium',
              scrolled ? 'h-[38px] px-4' : 'h-[38px] px-4 sm:px-4.5',
            )}
          >
            Download .dmg
          </a>

          <button
            type="button"
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
            className="inline-flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-full border border-white/80 bg-white/70 text-[#181715] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_0_0_0.5px_rgba(24,23,21,0.08)] backdrop-blur-md transition-colors hover:bg-white md:hidden"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              {menuOpen ? (
                <>
                  <path d="M6 6l12 12" />
                  <path d="M18 6L6 18" />
                </>
              ) : (
                <>
                  <path d="M4 8h16" />
                  <path d="M4 16h16" />
                </>
              )}
            </svg>
          </button>
        </div>
        </div>

        {/* Frosted Liquid Glass mobile dropdown sheet (sibling outside backdrop-filter capsule for real optical blur) */}
        <div
          aria-hidden={!menuOpen}
          className={cn(
            'liquid-glass-sheet absolute left-0 right-0 top-[calc(100%+10px)] z-50 mx-auto max-w-[1120px] origin-top overflow-hidden rounded-[22px] p-2 transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] md:hidden',
            menuOpen
              ? 'pointer-events-auto translate-y-0 scale-100 opacity-100'
              : 'pointer-events-none -translate-y-2 scale-[0.97] opacity-0',
          )}
        >
          <nav aria-label="Mobile" className="flex flex-col">
            {NAV_ITEMS.map((item) => {
              const active = activeId === item.id;
              return (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  onClick={() => setMenuOpen(false)}
                  className={cn(
                    'flex items-center justify-between rounded-[14px] px-4 py-3 text-[15px] transition-colors',
                    active
                      ? 'liquid-pill-indicator font-medium text-[#181715]'
                      : 'text-[#181715]/88 hover:bg-black/[0.035]',
                  )}
                >
                  <span>{item.label}</span>
                  {active && <span className="h-1.5 w-1.5 rounded-full bg-[#0E934E]" />}
                </a>
              );
            })}
            <a
              href={LINKS.repo}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setMenuOpen(false)}
              className="mt-1 flex items-center justify-between rounded-[14px] border-t border-black/[0.06] px-4 py-3 text-[14px] text-[#5E5A52] hover:bg-black/[0.035]"
            >
              <span>Source on GitHub</span>
              <span className="font-mono text-[11px]">↗</span>
            </a>
          </nav>
        </div>
      </div>
    </header>
  );
}
