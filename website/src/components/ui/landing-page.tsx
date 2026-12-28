import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { cn } from '@/lib/utils';

export interface StorySection {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
  commandExample: string;
  points: string[];
  visual: React.ReactNode;
}

export interface ScrollStoryProps {
  sections: StorySection[];
  className?: string;
}

export function ScrollStory({ sections, className }: ScrollStoryProps) {
  const [activeSection, setActiveSection] = useState(0);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [pill, setPill] = useState<{ left: number; width: number }>({ left: 0, width: 0 });
  const containerRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<(HTMLElement | null)[]>([]);
  const tabBarRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const rafRef = useRef<number | undefined>(undefined);

  const updateScroll = useCallback(() => {
    const scrollTop = window.scrollY;
    const docHeight = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    setScrollProgress(Math.min(Math.max(scrollTop / docHeight, 0), 1));

    const viewportCenter = window.innerHeight * 0.46;
    let closestIndex = 0;
    let minDistance = Infinity;

    sectionRefs.current.forEach((el, idx) => {
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const center = rect.top + rect.height / 2;
      const distance = Math.abs(center - viewportCenter);
      if (distance < minDistance) {
        minDistance = distance;
        closestIndex = idx;
      }
    });

    setActiveSection(closestIndex);
  }, []);

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (!ticking) {
        rafRef.current = requestAnimationFrame(() => {
          updateScroll();
          ticking = false;
        });
        ticking = true;
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    updateScroll();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [updateScroll]);

  // Measure sliding crystal pill on the desktop chapter switcher
  useLayoutEffect(() => {
    const measure = () => {
      const bar = tabBarRef.current;
      const activeBtn = tabRefs.current[activeSection];
      if (!bar || !activeBtn) return;
      const br = bar.getBoundingClientRect();
      const ar = activeBtn.getBoundingClientRect();
      setPill({ left: ar.left - br.left, width: ar.width });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [activeSection]);

  const jumpTo = (idx: number) => {
    setActiveSection(idx);
    sectionRefs.current[idx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div ref={containerRef} className={cn('relative w-full', className)}>
      {/* Hairline emerald reading progress indicator */}
      <div className="pointer-events-none fixed left-0 top-0 z-50 h-[1.5px] w-full bg-transparent">
        <div
          className="h-full origin-left bg-[#0E934E] opacity-85 will-change-transform"
          style={{
            transform: `scaleX(${scrollProgress})`,
            transition: 'transform 120ms ease-out',
          }}
        />
      </div>

      <div className="site-container px-5 sm:px-8 md:px-10">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-14">
          {/* Scrolling narrative chapters */}
          <div className="lg:col-span-5">
            {sections.map((section, idx) => {
              const isActive = activeSection === idx;
              return (
                <article
                  key={section.id}
                  id={section.id}
                  ref={(el) => {
                    sectionRefs.current[idx] = el;
                  }}
                  className={cn(
                    'flex flex-col justify-center py-10 transition-opacity duration-500 lg:min-h-[64vh] lg:py-14',
                    isActive ? 'lg:opacity-100' : 'lg:opacity-35',
                  )}
                >
                  <div className="mb-3 flex items-baseline gap-2.5">
                    <span
                      className="tabular-nums text-[19px] italic leading-none text-[#0A703B]"
                      style={{ fontFamily: 'var(--font-serif)' }}
                    >
                      0{idx + 1}
                    </span>
                    <span className="eyebrow">{section.eyebrow}</span>
                  </div>

                  <h2
                    className="mb-3.5 text-[clamp(1.95rem,3vw,2.55rem)] font-medium leading-[1.08] tracking-[-0.03em] text-[#181715]"
                    style={{ fontFamily: 'var(--font-serif)' }}
                  >
                    {section.title}
                  </h2>

                  <p className="mb-5 max-w-[42ch] text-[15.5px] leading-[1.64] text-[#5E5A52]">
                    {section.description}
                  </p>

                  {/* Minimal editorial quote rule (no heavy rounded gray box) */}
                  <blockquote className="mb-6 border-l-2 border-[#0E934E] py-0.5 pl-4">
                    <span className="eyebrow block text-[9.5px]">Say</span>
                    <span
                      className="mt-1 block text-[17px] italic leading-[1.35] text-[#181715]"
                      style={{ fontFamily: 'var(--font-serif)' }}
                    >
                      “{section.commandExample}”
                    </span>
                  </blockquote>

                  <ul className="space-y-2.5 border-t border-[#ECE9E2] pt-4">
                    {section.points.map((pt) => (
                      <li
                        key={pt}
                        className="flex items-start gap-2.5 text-[13.5px] leading-[1.54] text-[#5E5A52]"
                      >
                        <span aria-hidden="true" className="text-[#0E934E]">
                          —
                        </span>
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>

                  {/* Mobile / tablet inline window floating directly on white */}
                  <div className="mt-7 lg:hidden">{section.visual}</div>
                </article>
              );
            })}
          </div>

          {/* Sticky floating window showcase directly on pure white canvas (no muddy beige mat) */}
          <div className="hidden lg:col-span-7 lg:block">
            <div className="sticky top-20 flex h-[calc(100vh-6rem)] flex-col justify-center">
              {/* Interactive gliding chapter switcher pill */}
              <div className="mb-5 flex justify-center">
                <div
                  ref={tabBarRef}
                  role="tablist"
                  aria-label="Preview chapters"
                  className="relative inline-flex items-center rounded-full border border-[#E6E2DA] bg-[#F6F4EF] p-1"
                >
                  <span
                    aria-hidden="true"
                    className="liquid-pill-indicator pointer-events-none absolute bottom-1 top-1 rounded-full transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    style={{
                      width: `${pill.width}px`,
                      transform: `translateX(${pill.left}px)`,
                    }}
                  />
                  {sections.map((section, idx) => {
                    const isActive = activeSection === idx;
                    return (
                      <button
                        key={section.id}
                        ref={(el) => {
                          tabRefs.current[idx] = el;
                        }}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => jumpTo(idx)}
                        className={cn(
                          'relative z-10 cursor-pointer whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12px] transition-colors',
                          isActive
                            ? 'font-medium text-[#181715]'
                            : 'text-[#6D6960] hover:text-[#181715]',
                        )}
                      >
                        <span className="tabular-nums mr-1.5 font-mono text-[10px] opacity-60">
                          0{idx + 1}
                        </span>
                        {section.eyebrow}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Elevated app window stack */}
              <div className="relative w-full">
                {sections.map((section, idx) => {
                  const isActive = activeSection === idx;
                  return (
                    <div
                      key={section.id}
                      aria-hidden={!isActive}
                      className={cn(
                        'w-full transition-all duration-450 ease-[cubic-bezier(0.22,1,0.36,1)]',
                        isActive
                          ? 'relative translate-y-0 scale-100 opacity-100'
                          : 'pointer-events-none absolute inset-0 translate-y-3 scale-[0.985] opacity-0',
                      )}
                    >
                      {section.visual}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ScrollStory;
