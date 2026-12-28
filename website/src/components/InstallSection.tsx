import { useState } from 'react';
import { LINKS, RELEASE_META } from '@/lib/links';

function CopyCommand({ label, command }: { label: string; command: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex flex-col gap-2.5 border-b border-[#E6E2DA] py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-[13.5px] font-medium text-[#181715]">{label}</p>
        <code className="mt-1 block overflow-x-auto font-mono text-[12.5px] text-[#5E5A52]">
          {command}
        </code>
      </div>
      <button
        type="button"
        onClick={handleCopy}
        className="btn-secondary w-fit flex-shrink-0 cursor-pointer rounded-[7px] px-3 py-1.5 font-mono text-[11px]"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

export function InstallSection() {
  return (
    <section id="install" className="scroll-mt-20 border-t border-[#ECE9E2] bg-white py-24 md:py-32">
      <div className="site-container px-5 sm:px-8 md:px-10">
        <div className="reveal-block flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="max-w-xl">
            <p className="eyebrow">Install on macOS</p>
            <h2
              className="mt-3 text-[clamp(2.1rem,3.8vw,3.1rem)] font-medium leading-[1.08] tracking-[-0.032em] text-[#181715]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              Up and running in two minutes.
            </h2>
          </div>

          <a
            href={LINKS.dmg}
            className="btn-primary inline-flex w-fit items-center justify-center gap-2 rounded-[8px] px-5 py-2.5 text-[13.5px] font-medium"
          >
            Download .dmg ({RELEASE_META.sizeLabel})
          </a>
        </div>

        {/* Classic open serif step timeline */}
        <div className="reveal-block mt-16 grid grid-cols-1 gap-10 border-t border-[#E0DCD2] pt-10 md:grid-cols-3 md:gap-12">
          {[
            {
              num: '01',
              title: 'Drag to Applications',
              body: 'Open aeio_0.1.0_x64.dmg and move aeio.app into your Applications folder.',
            },
            {
              num: '02',
              title: 'Grant three permissions',
              body: 'Enable Screen Recording, Accessibility, and Microphone in System Settings, then restart once.',
            },
            {
              num: '03',
              title: 'Choose your provider',
              body: 'Select local Ollama or save a Gemini, Claude, or OpenAI key inside macOS Keychain.',
            },
          ].map((step) => (
            <div key={step.num}>
              <span
                className="tabular-nums block text-[36px] leading-none text-[#0A703B]"
                style={{ fontFamily: 'var(--font-serif)', fontStyle: 'italic' }}
              >
                {step.num}
              </span>
              <h3 className="mt-4 text-[17px] font-medium tracking-[-0.015em] text-[#181715]">
                {step.title}
              </h3>
              <p className="mt-2 max-w-[30ch] text-[14.5px] leading-[1.6] text-[#5E5A52]">
                {step.body}
              </p>
            </div>
          ))}
        </div>

        {/* Clean checksum strip */}
        <div className="reveal-block mt-14 flex flex-col gap-3 rounded-[14px] border border-[#E6E2DA] bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12px] text-[#5E5A52]">
            <span className="font-medium text-[#181715]">{RELEASE_META.fileName}</span>
            <span className="text-[#D2CEC4]">/</span>
            <span className="tabular-nums">
              SHA-256: {RELEASE_META.sha256.slice(0, 18)}…{RELEASE_META.sha256.slice(-8)}
            </span>
          </div>
          <a
            href={LINKS.shaFile}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-[11.5px] text-[#181715] underline decoration-[#CFCBC0] underline-offset-4 transition-colors hover:decoration-[#181715]"
          >
            View SHA256SUMS.txt
          </a>
        </div>

        {/* Terminal helpers */}
        <div className="reveal-block mt-14">
          <p className="eyebrow mb-2">Quick commands</p>
          <div className="border-t border-[#E6E2DA]">
            <CopyCommand
              label="If macOS says the unsigned app is damaged"
              command="xattr -cr /Applications/aeio.app"
            />
            <CopyCommand
              label="Install Rosetta 2 (Apple Silicon Macs)"
              command="softwareupdate --install-rosetta"
            />
            <CopyCommand
              label="Verify installer integrity"
              command="shasum -a 256 aeio_0.1.0_x64.dmg"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
