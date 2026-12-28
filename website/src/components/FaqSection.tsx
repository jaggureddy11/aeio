import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { LINKS } from '@/lib/links';

function InlineCopyCode({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      title="Click to copy command"
      className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-[#E6E2DA] bg-[#F6F4EF] px-1.5 py-0.5 align-baseline font-mono text-[12px] text-[#181715] transition-colors hover:border-[#CFCBC0] hover:bg-[#EFECE5]"
    >
      <span>{command}</span>
      <span className="text-[10px] text-[#0A703B]">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

type Category = 'all' | 'setup' | 'privacy' | 'models';

interface FaqItem {
  id: string;
  category: Exclude<Category, 'all'>;
  categoryLabel: string;
  question: string;
  answer: ReactNode;
}

const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'setup', label: 'Setup' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'models', label: 'Models' },
];

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'apple-silicon',
    category: 'setup',
    categoryLabel: 'Setup',
    question: 'Does Aeio work on Apple Silicon (M1–M4) Macs?',
    answer: (
      <>
        Yes. This <code className="font-mono text-[13px] text-[#181715]">v0.1.0</code> build is
        compiled for Intel (<code className="font-mono text-[13px] text-[#181715]">x64</code>) and
        runs on Apple Silicon through Rosetta 2. If macOS prompts to install Rosetta on first
        launch, accept and reopen Aeio — or install it manually with{' '}
        <InlineCopyCode command="softwareupdate --install-rosetta" />
        .
      </>
    ),
  },
  {
    id: 'unsigned-app',
    category: 'setup',
    categoryLabel: 'Setup',
    question: 'Why does macOS say the app is unsigned or damaged?',
    answer: (
      <>
        Because <code className="font-mono text-[13px] text-[#181715]">v0.1.0</code> is not yet
        Apple-notarized, Gatekeeper warns on first launch. Open it via Right-click → Open (or
        System Settings → Privacy &amp; Security → Open Anyway). If macOS reports it as damaged,
        clear the quarantine flag with{' '}
        <InlineCopyCode command="xattr -cr /Applications/aeio.app" />
        .
      </>
    ),
  },
  {
    id: 'permissions',
    category: 'setup',
    categoryLabel: 'Setup',
    question: 'Which macOS permissions are required, and why?',
    answer: (
      <>
        Three standard macOS permissions: <strong>Screen Recording</strong> to inspect the active
        display when you ask or press <span className="kbd-key-sm">Cmd</span>{' '}
        <span className="kbd-key-sm">Shift</span> <span className="kbd-key-sm">O</span>,{' '}
        <strong>Accessibility</strong> to click, type, and detect password fields, and{' '}
        <strong>Microphone</strong> for live voice commands. Restart Aeio once after enabling them.
      </>
    ),
  },
  {
    id: 'passwords-otp',
    category: 'privacy',
    categoryLabel: 'Privacy',
    question: 'Can Aeio see my passwords or login code notifications?',
    answer: (
      <>
        Every screenshot passes through a single Rust masking step before leaving your Mac. It
        scans visible windows front to back, blacks out password fields and floating OTP banners,
        skips Aeio&apos;s own windows, and re-checks window bounds after capture. If a window
        cannot be verified, that region is blacked out rather than sent raw.
      </>
    ),
  },
  {
    id: 'blocked-apps',
    category: 'privacy',
    categoryLabel: 'Privacy',
    question: 'Which apps stay blocked from automated input?',
    answer: (
      <>
        Everyday apps like Safari, Mail, Finder, Notes, Music, Calendar, and Photos launch without
        allowlist toggles. Password managers (such as 1Password), Keychain, Terminal, and System
        Settings remain strictly blocked from automated reading and typing so sensitive tools are
        never driven unsupervised.
      </>
    ),
  },
  {
    id: 'instant-stop',
    category: 'privacy',
    categoryLabel: 'Privacy',
    question: 'How do I stop Aeio immediately mid-task?',
    answer: (
      <>
        Press <span className="kbd-key-sm">esc</span> twice, move your mouse, speak over it, or
        click Stop in the notch or main window. Voice capture stops and all queued actions clear
        immediately — human input always takes priority.
      </>
    ),
  },
  {
    id: 'confirmations',
    category: 'privacy',
    categoryLabel: 'Privacy',
    question: 'Will it send emails, delete files, or pay without asking?',
    answer: (
      <>
        No. Sending messages, deleting files, dragging items to Trash, making payments, credential
        changes, and pressing Enter in risky contexts all pause behind a fresh single-use
        confirmation prompt. Normal browsing and Finder navigation continue without needless popups.
      </>
    ),
  },
  {
    id: 'offline-ollama',
    category: 'models',
    categoryLabel: 'Models',
    question: 'Can I run Aeio completely offline for free?',
    answer: (
      <>
        Yes. Choose <strong>Ollama</strong> in Settings to run local models with zero API cost.
        Your conversations, preferences, and hybrid keyword/vector memory live locally in SQLite on
        your Mac and never need to touch a cloud account.
      </>
    ),
  },
  {
    id: 'cloud-routing',
    category: 'models',
    categoryLabel: 'Models',
    question: 'Which cloud AI providers work, and are screenshots rerouted?',
    answer: (
      <>
        Save your own API key for Gemini, Claude, or OpenAI directly in macOS Keychain. Aeio routes
        strictly to the provider you select — there are zero silent fallbacks to another cloud
        service if a request fails.
      </>
    ),
  },
  {
    id: 'known-limits',
    category: 'setup',
    categoryLabel: 'Setup',
    question: 'What is still unfinished or unverified in v0.1.0?',
    answer: (
      <>
        Custom-drawn canvas or WebGL password fields and plain-text revealed passwords cannot be
        detected by accessibility role scanning yet. Live hardware checks listed in{' '}
        <a
          href={LINKS.releaseCheck}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#181715] underline decoration-[#CFCBC0] underline-offset-4 transition-colors hover:decoration-[#181715]"
        >
          RELEASE_CHECK.md
        </a>{' '}
        also remain pending across dual physical monitors, sleep/wake cycles, and macOS Spaces.
      </>
    ),
  },
];

export function FaqSection() {
  const [category, setCategory] = useState<Category>('all');
  const [openId, setOpenId] = useState<string | null>(FAQ_ITEMS[0].id);

  const visible =
    category === 'all' ? FAQ_ITEMS : FAQ_ITEMS.filter((item) => item.category === category);

  const handleCategoryChange = (next: Category) => {
    setCategory(next);
    const nextList = next === 'all' ? FAQ_ITEMS : FAQ_ITEMS.filter((i) => i.category === next);
    if (!nextList.some((i) => i.id === openId)) {
      setOpenId(nextList[0]?.id ?? null);
    }
  };

  return (
    <section id="faq" className="scroll-mt-20 border-t border-[#ECE9E2] bg-white py-24 md:py-32">
      <div className="site-container px-5 sm:px-8 md:px-10">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-16">
          {/* Left sticky editorial rail */}
          <div className="reveal-block lg:col-span-4">
            <div className="lg:sticky lg:top-24">
              <p className="eyebrow">Questions</p>
              <h2
                className="mt-3 text-[clamp(2.1rem,3.6vw,2.95rem)] font-medium leading-[1.06] tracking-[-0.032em] text-[#181715]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                Frequently asked.
              </h2>
              <p className="mt-4 max-w-[34ch] text-[15px] leading-[1.6] text-[#5E5A52]">
                Straight answers about macOS setup, privacy boundaries, and what v0.1.0 does today.
              </p>

              {/* Calm underline category filter */}
              <div
                role="tablist"
                aria-label="Filter FAQ by topic"
                className="mt-8 flex flex-wrap gap-x-5 gap-y-2 border-b border-[#ECE9E2]"
              >
                {CATEGORIES.map((cat) => {
                  const active = category === cat.id;
                  const count =
                    cat.id === 'all'
                      ? FAQ_ITEMS.length
                      : FAQ_ITEMS.filter((i) => i.category === cat.id).length;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => handleCategoryChange(cat.id)}
                      className={cn(
                        'relative cursor-pointer pb-3 text-[13px] transition-colors focus:outline-none',
                        active
                          ? 'font-medium text-[#181715]'
                          : 'text-[#8A857C] hover:text-[#181715]',
                      )}
                    >
                      <span>{cat.label}</span>
                      <span className="tabular-nums ml-1.5 font-mono text-[10px] opacity-65">
                        {count}
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute inset-x-0 -bottom-px h-[1.5px] bg-[#0E934E] transition-opacity duration-200',
                          active ? 'opacity-100' : 'opacity-0',
                        )}
                      />
                    </button>
                  );
                })}
              </div>

              <div className="mt-8">
                <a
                  href={LINKS.issues}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#5E5A52] underline decoration-[#D2CEC4] underline-offset-4 transition-colors hover:text-[#181715] hover:decoration-[#181715]"
                >
                  <span>Have another question? Open an issue</span>
                  <span aria-hidden="true">↗</span>
                </a>
              </div>
            </div>
          </div>

          {/* Right open hairline accordion ledger */}
          <div className="reveal-block lg:col-span-8">
            <div className="border-t border-[#E6E2DA]">
              {visible.map((item, idx) => {
                const isOpen = openId === item.id;
                const displayNum = String(idx + 1).padStart(2, '0');
                return (
                  <div key={item.id} className="border-b border-[#E6E2DA]">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={`faq-panel-${item.id}`}
                      onClick={() => setOpenId(isOpen ? null : item.id)}
                      className="group flex w-full cursor-pointer items-start justify-between gap-5 py-6 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0E934E]/35 rounded-sm sm:gap-8"
                    >
                      <div className="flex min-w-0 items-baseline gap-4 sm:gap-6">
                        <span
                          className={cn(
                            'tabular-nums flex-shrink-0 text-[15px] italic transition-colors duration-200',
                            isOpen ? 'text-[#0A703B]' : 'text-[#8A857C] group-hover:text-[#181715]',
                          )}
                          style={{ fontFamily: 'var(--font-serif)' }}
                        >
                          {displayNum}
                        </span>
                        <h3
                          className={cn(
                            'text-[18px] font-medium leading-[1.32] tracking-[-0.02em] transition-colors sm:text-[20px]',
                            isOpen
                              ? 'text-[#181715]'
                              : 'text-[#181715]/88 group-hover:text-[#181715]',
                          )}
                          style={{ fontFamily: 'var(--font-serif)' }}
                        >
                          {item.question}
                        </h3>
                      </div>

                      <span
                        aria-hidden="true"
                        className={cn(
                          'mt-1.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
                          isOpen
                            ? 'rotate-45 border-[#181715] bg-[#181715] text-white'
                            : 'border-[#DDD9CE] bg-white text-[#5E5A52] group-hover:border-[#181715] group-hover:text-[#181715]',
                        )}
                      >
                        <svg
                          width="11"
                          height="11"
                          viewBox="0 0 12 12"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                        >
                          <path d="M6 1.5v9M1.5 6h9" />
                        </svg>
                      </span>
                    </button>

                    {/* Weighted GPU-smooth grid-row accordion reveal */}
                    <div
                      id={`faq-panel-${item.id}`}
                      role="region"
                      className={cn(
                        'grid transition-[grid-template-rows,opacity] duration-350 ease-[cubic-bezier(0.22,1,0.36,1)]',
                        isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
                      )}
                    >
                      <div className="overflow-hidden">
                        <div className="pb-6 pl-8 pr-4 sm:pl-11 sm:pr-12">
                          <p className="max-w-[60ch] text-[15px] leading-[1.68] text-[#5E5A52]">
                            {item.answer}
                          </p>
                          <p className="eyebrow mt-3 text-[9.5px] opacity-75">
                            {item.categoryLabel}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
