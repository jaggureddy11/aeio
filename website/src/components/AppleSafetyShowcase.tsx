import { Fragment, useState } from 'react';
import { CaptureMaskInteractive, LiveKillSwitch } from '@/components/SafetyInteractive';

const PROVIDERS = [
  {
    id: 'ollama',
    label: 'Ollama',
    badge: 'Local only',
    detail: 'Chats & memory never leave your MacBook.',
    meta: 'Offline · $0 API cost',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    badge: 'BYOK',
    detail: 'Uses your Keychain key directly. Zero silent fallbacks.',
    meta: 'Keychain-stored key',
  },
  {
    id: 'claude',
    label: 'Claude',
    badge: 'BYOK',
    detail: 'Strict single-provider routing for writing & reasoning.',
    meta: 'Keychain-stored key',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    badge: 'BYOK',
    detail: 'Swaps cleanly mid-session without losing context.',
    meta: 'Keychain-stored key',
  },
];

const COMPARE_ITEMS = [
  {
    title: 'Sees your active window',
    chat: 'Manual screenshots',
    aeio: 'Reads live via Cmd+Shift+O',
  },
  {
    title: 'Acts inside everyday apps',
    chat: 'Text instructions only',
    aeio: 'Clicks, types, and fills forms',
  },
  {
    title: 'Protects passwords & OTPs',
    chat: 'Relies on manual cropping',
    aeio: 'Masked pre-send automatically',
  },
  {
    title: 'Stops mid-action',
    chat: 'Wait for response',
    aeio: 'Esc twice or move your mouse',
  },
  {
    title: 'Runs privately offline',
    chat: 'Cloud account required',
    aeio: 'Local Ollama + SQLite memory',
  },
];

export function AppleSafetyShowcase() {
  const [providerId, setProviderId] = useState('ollama');
  const active = PROVIDERS.find((p) => p.id === providerId) ?? PROVIDERS[0];

  return (
    <section id="safety" className="scroll-mt-20 border-t border-[#ECE9E2] bg-white py-24 md:py-32">
      <div className="site-container px-5 sm:px-8 md:px-10">
        {/* Classic centered editorial header */}
        <div className="reveal-block mx-auto max-w-2xl text-center">
          <p className="eyebrow text-[#0A703B]">Privacy &amp; Safety</p>
          <h2
            className="mt-3 text-[clamp(2.2rem,4.2vw,3.4rem)] font-medium leading-[1.06] tracking-[-0.034em] text-[#181715]"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            Built to stay out of what&apos;s private.
          </h2>
          <p className="mx-auto mt-4 max-w-[46ch] text-[16.5px] leading-[1.6] text-[#5E5A52]">
            Every screen capture, click, and keystroke passes through native guards designed to fail
            closed — never silently leak.
          </p>
        </div>

        {/* Cohesive alabaster gallery grid — unified neutral tone & consistent typography */}
        <div className="mt-14 grid grid-cols-1 gap-5 md:grid-cols-12">
          {/* Full-width Screen Guard */}
          <div className="gallery-tile reveal-block rounded-[24px] p-7 sm:p-10 md:col-span-12 md:p-12">
            <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
              <div className="lg:col-span-5">
                <p className="eyebrow text-[#0A703B]">Screen Guard</p>
                <h3
                  className="mt-3 text-[clamp(1.75rem,2.6vw,2.2rem)] font-medium leading-[1.12] tracking-[-0.028em] text-[#181715]"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  Hides secrets before a frame leaves your Mac.
                </h3>
                <p className="mt-4 text-[15px] leading-[1.62] text-[#5E5A52]">
                  Even in background browser tabs or floating notification banners. Aeio scans
                  visible windows front to back, blacks out password fields and OTP codes, and
                  re-checks bounds after capture.
                </p>
              </div>

              <div className="lg:col-span-7">
                <div
                  className="rounded-[14px] border border-[#E6E2DA] bg-white p-5 sm:p-6"
                  style={{ boxShadow: 'var(--shadow-card)' }}
                >
                  <CaptureMaskInteractive />
                </div>
              </div>
            </div>
          </div>

          {/* Human Override */}
          <div className="gallery-tile reveal-block flex flex-col justify-between rounded-[24px] p-8 md:col-span-6 md:p-10">
            <div>
              <p className="eyebrow">Human Override</p>
              <h3
                className="mt-3 text-[26px] font-medium leading-[1.16] tracking-[-0.026em] text-[#181715]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                Stop everything in an instant.
              </h3>
              <p className="mt-3 max-w-md text-[15px] leading-[1.6] text-[#5E5A52]">
                Move your mouse or tap Escape twice to stop voice input and clear queued actions
                immediately. You always win control.
              </p>
            </div>
            <div
              className="mt-7 rounded-[14px] border border-[#E6E2DA] bg-white p-6"
              style={{ boxShadow: 'var(--shadow-card)' }}
            >
              <LiveKillSwitch />
            </div>
          </div>

          {/* Strict Routing — unified alabaster surface, emerald accent only in details */}
          <div className="gallery-tile reveal-block flex flex-col justify-between rounded-[24px] p-8 md:col-span-6 md:p-10">
            <div>
              <p className="eyebrow">Strict Routing</p>
              <h3
                className="mt-3 text-[26px] font-medium leading-[1.16] tracking-[-0.026em] text-[#181715]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                Your AI. Zero silent fallbacks.
              </h3>
              <p className="mt-3 max-w-md text-[15px] leading-[1.6] text-[#5E5A52]">
                Switch between fully offline Ollama or your own Keychain API keys. Aeio never
                secretly reroutes screenshots to another provider.
              </p>
            </div>

            <div
              className="mt-7 rounded-[14px] border border-[#E6E2DA] bg-white p-5"
              style={{ boxShadow: 'var(--shadow-card)' }}
            >
              <div className="flex flex-wrap gap-1 rounded-[9px] bg-[#F6F4EF] p-1">
                {PROVIDERS.map((p) => {
                  const isOn = p.id === providerId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setProviderId(p.id)}
                      className={
                        isOn
                          ? 'flex-1 cursor-pointer rounded-[7px] bg-[#181715] px-3 py-2 text-[12.5px] font-medium text-white transition-all'
                          : 'flex-1 cursor-pointer rounded-[7px] px-3 py-2 text-[12.5px] font-medium text-[#5E5A52] transition-colors hover:text-[#181715]'
                      }
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              <div
                key={active.id}
                className="mt-4 flex items-start justify-between gap-4 px-1"
                style={{ animation: 'gentleFadeUp 200ms ease' }}
              >
                <div>
                  <p className="text-[14.5px] font-medium text-[#181715]">{active.label}</p>
                  <p className="mt-1 text-[13px] leading-[1.52] text-[#5E5A52]">{active.detail}</p>
                </div>
                <div className="flex-shrink-0 text-right">
                  <span className="inline-block rounded-[4px] bg-[#EEF4F0] px-2 py-0.5 font-mono text-[10px] font-medium text-[#0A703B]">
                    {active.badge}
                  </span>
                  <p className="mt-1 font-mono text-[10px] text-[#8A857C]">{active.meta}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Local Memory */}
          <div className="gallery-tile reveal-block flex flex-col justify-between rounded-[24px] p-8 md:col-span-4">
            <div>
              <p className="eyebrow">Local Memory</p>
              <h3
                className="mt-2.5 text-[21px] font-medium tracking-[-0.02em] text-[#181715]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                Private on-device recall
              </h3>
              <p className="mt-2 text-[14.5px] leading-[1.58] text-[#5E5A52]">
                Hybrid keyword and vector search stored in SQLite right on your Mac.
              </p>
            </div>
            <div className="mt-7 space-y-2">
              {['Prefers concise replies', 'Workspace: Personal', 'Keep memory off cloud'].map(
                (mem) => (
                  <div
                    key={mem}
                    className="flex items-center gap-2.5 rounded-[10px] border border-[#ECE9E2] bg-white px-3.5 py-2.5 text-[12.5px] text-[#181715]"
                    style={{ boxShadow: 'var(--shadow-subtle)' }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[#0E934E]" />
                    <span>{mem}</span>
                  </div>
                ),
              )}
            </div>
          </div>

          {/* Protected Apps */}
          <div className="gallery-tile reveal-block flex flex-col justify-between rounded-[24px] p-8 md:col-span-4">
            <div>
              <p className="eyebrow">Protected Apps</p>
              <h3
                className="mt-2.5 text-[21px] font-medium tracking-[-0.02em] text-[#181715]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                Guarded by design
              </h3>
              <p className="mt-2 text-[14.5px] leading-[1.58] text-[#5E5A52]">
                Password managers, Keychain, Terminal, and System Settings block automated input.
              </p>
            </div>
            <div
              className="mt-7 flex items-center gap-3 rounded-[12px] border border-[#ECE9E2] bg-white p-4"
              style={{ boxShadow: 'var(--shadow-subtle)' }}
            >
              <img src="/icons/terminal.png" alt="Terminal" loading="lazy" decoding="async" className="h-10 w-10 object-contain" />
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[10px] bg-[#181715] text-white">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
              </div>
              <div className="min-w-0">
                <p className="truncate text-[12.5px] font-medium text-[#181715]">Input blocked</p>
                <p className="font-mono text-[10.5px] text-[#8A857C]">Keychain · 1Password</p>
              </div>
            </div>
          </div>

          {/* Single-Use Confirmations */}
          <div className="gallery-tile reveal-block flex flex-col justify-between rounded-[24px] p-8 md:col-span-4">
            <div>
              <p className="eyebrow">Single-Use Approval</p>
              <h3
                className="mt-2.5 text-[21px] font-medium tracking-[-0.02em] text-[#181715]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                Asks before acting
              </h3>
              <p className="mt-2 text-[14.5px] leading-[1.58] text-[#5E5A52]">
                Fresh confirmation before sending, deleting, paying, or pressing Enter.
              </p>
            </div>
            <div
              className="mt-7 rounded-[12px] border border-[#ECE9E2] bg-white p-4"
              style={{ boxShadow: 'var(--shadow-subtle)' }}
            >
              <p className="text-[13px] font-medium text-[#181715]">Send this message?</p>
              <div className="mt-3 flex gap-2">
                <span className="flex-1 rounded-[7px] bg-[#F6F4EF] py-1.5 text-center text-[12px] font-medium text-[#181715]">
                  Cancel
                </span>
                <span className="flex-1 rounded-[7px] bg-[#181715] py-1.5 text-center text-[12px] font-medium text-white">
                  Allow once
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Classic pixel-aligned Comparison Ledger */}
        <div className="reveal-block mt-24 md:mt-32">
          <div className="mx-auto max-w-xl text-center">
            <p className="eyebrow">Why desktop-native</p>
            <h2
              className="mt-3 text-[clamp(2rem,3.5vw,2.9rem)] font-medium leading-[1.08] tracking-[-0.032em] text-[#181715]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              Beyond a browser tab.
            </h2>
          </div>

          <div className="mt-10 overflow-hidden rounded-[24px] border border-[#E6E2DA] bg-white">
            {/* Table Header */}
            <div className="grid grid-cols-1 border-b border-[#E6E2DA] bg-[#F6F4EF] px-6 py-4 sm:grid-cols-12 sm:px-8">
              <div className="eyebrow hidden sm:col-span-5 sm:block">Capability</div>
              <div className="eyebrow hidden sm:col-span-3 sm:block">Plain chatbot</div>
              <div className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#0A703B] sm:col-span-4">
                <img src="/logo-mark.png" alt="Aeio" className="h-3.5 w-auto object-contain" />
                <span>Aeio on macOS</span>
              </div>
            </div>

            {/* Strictly aligned rows across every column */}
            <div className="divide-y divide-[#ECE9E2]">
              {COMPARE_ITEMS.map((item) => (
                <Fragment key={item.title}>
                  <div className="grid grid-cols-1 items-baseline gap-1.5 px-6 py-5 sm:grid-cols-12 sm:gap-4 sm:px-8">
                    <p className="text-[14.5px] font-medium text-[#181715] sm:col-span-5">
                      {item.title}
                    </p>
                    <p className="text-[13.5px] text-[#8A857C] sm:col-span-3">{item.chat}</p>
                    <p className="inline-flex items-center gap-2 text-[13.5px] font-medium text-[#0A703B] sm:col-span-4">
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        className="flex-shrink-0"
                        aria-hidden="true"
                      >
                        <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span>{item.aeio}</span>
                    </p>
                  </div>
                </Fragment>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
