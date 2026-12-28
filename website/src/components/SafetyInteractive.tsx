import { useEffect, useState } from 'react';
import { emitGlobalHalt, emitGlobalResume } from '@/lib/links';

export function CaptureMaskInteractive() {
  const [split, setSplit] = useState(50);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="eyebrow">
          <span className="sm:hidden">Drag to compare</span>
          <span className="hidden sm:inline">Drag curtain to inspect</span>
        </span>
        <div className="flex items-center gap-2 whitespace-nowrap font-mono text-[10.5px]">
          <span className={split < 35 ? 'text-[#181715]' : 'text-[#8A857C]'}>Raw</span>
          <span className="text-[#D2CEC4]">/</span>
          <span className={split >= 35 ? 'font-medium text-[#0A703B]' : 'text-[#8A857C]'}>
            Masked
          </span>
        </div>
      </div>

      {/* Optical split view — crisp labels positioned cleanly on each half */}
      <div className="relative h-[224px] select-none overflow-hidden rounded-[12px] border border-[#E6E2DA] bg-[#F6F4EF] sm:h-[176px]">
        {/* Base layer: RAW desktop window */}
        <div className="absolute inset-0 flex flex-col justify-between p-5">
          <div className="flex items-center justify-between text-[11px] text-[#8A857C]">
            <span className="font-medium text-[#181715]">Background tab</span>
            <span className="font-mono">Unmasked</span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-[8px] border border-[#E6E2DA] bg-white px-3.5 py-2.5">
              <div className="mb-1 text-[10.5px] text-[#8A857C]">Password field</div>
              <div className="font-mono text-[13px] tracking-wider text-[#181715]">
                ••••••••••
              </div>
            </div>
            <div className="rounded-[8px] border border-[#E6E2DA] bg-white px-3.5 py-2.5">
              <div className="mb-1 text-[10.5px] text-[#8A857C]">Messages banner</div>
              <div className="text-[12.5px] text-[#181715]">
                Code: <strong className="tabular-nums font-mono">492-814</strong>
              </div>
            </div>
          </div>

          <p className="font-mono text-[10px] text-[#8A857C]">
            Visible before guard
          </p>
        </div>

        {/* Masked overlay layer clipped by slider */}
        <div
          className="absolute inset-0 flex flex-col justify-between bg-[#151412] p-5 text-[#F6F4EF]"
          style={{ clipPath: `inset(0 0 0 ${100 - split}%)` }}
        >
          <div className="flex items-center justify-end text-[11px]">
            <span className="font-mono text-[#34D399]">Masked frame</span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-[8px] border border-white/15 bg-black px-3.5 py-3">
              <span className="inline-flex items-center gap-2 text-[12px] font-medium text-white">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                <span className="sm:hidden">Hidden</span>
                <span className="hidden sm:inline">Password hidden</span>
              </span>
              <span className="hidden font-mono text-[9.5px] text-white/45 sm:inline">Secure</span>
            </div>
            <div className="flex items-center justify-between rounded-[8px] border border-white/15 bg-black px-3.5 py-3">
              <span className="inline-flex items-center gap-2 text-[12px] font-medium text-white">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                <span className="sm:hidden">Masked</span>
                <span className="hidden sm:inline">OTP hidden</span>
              </span>
              <span className="hidden font-mono text-[9.5px] text-white/45 sm:inline">Banner</span>
            </div>
          </div>

          <p className="text-right font-mono text-[10px] text-white/50">
            Re-checked post-capture
          </p>
        </div>

        {/* Vertical divider handle */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 z-10 w-[1.5px] bg-[#0E934E]"
          style={{ left: `${100 - split}%` }}
        >
          <div className="absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[#0E934E]/45 bg-white text-[#181715] shadow-[0_2px_10px_rgba(24,23,21,0.16)]">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M9 6l-6 6 6 6M15 6l6 6-6 6" />
            </svg>
          </div>
        </div>

        <input
          type="range"
          min={4}
          max={96}
          value={100 - split}
          onChange={(e) => setSplit(100 - Number(e.target.value))}
          aria-label="Compare raw desktop window against Aeio masked capture"
          className="absolute inset-0 z-20 h-full w-full cursor-ew-resize opacity-0"
        />
      </div>
    </div>
  );
}

export function LiveKillSwitch() {
  const [halted, setHalted] = useState(false);
  const [pressIdx, setPressIdx] = useState<number>(0);

  useEffect(() => {
    const onHalt = () => {
      setHalted(true);
      setPressIdx(2);
      window.setTimeout(() => setPressIdx(0), 260);
    };
    const onResume = () => setHalted(false);
    window.addEventListener('aeio:halt', onHalt);
    window.addEventListener('aeio:resume', onResume);
    return () => {
      window.removeEventListener('aeio:halt', onHalt);
      window.removeEventListener('aeio:resume', onResume);
    };
  }, []);

  const triggerHalted = () => {
    emitGlobalHalt();
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between rounded-[10px] border border-[#E6E2DA] bg-[#F6F4EF] px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <span
            className={
              halted
                ? 'h-2 w-2 rounded-full bg-[#181715]'
                : 'h-2 w-2 rounded-full bg-[#0E934E]'
            }
          />
          <span className="font-mono text-[11.5px] text-[#181715]">
            {halted ? 'Halted — voice & queue cleared' : 'Running — press Esc twice to test'}
          </span>
        </div>
        {halted && (
          <button
            type="button"
            onClick={() => emitGlobalResume()}
            className="cursor-pointer font-mono text-[11px] text-[#5E5A52] underline underline-offset-4 hover:text-[#181715]"
          >
            Resume
          </button>
        )}
      </div>

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => {
            setPressIdx(1);
            window.setTimeout(() => triggerHalted(), 130);
          }}
          className={`kbd-key cursor-pointer ${pressIdx >= 1 ? 'pressed' : ''}`}
          aria-label="Test first Escape key"
        >
          esc
        </button>
        <span className="font-mono text-[11px] text-[#8A857C]">×</span>
        <button
          type="button"
          onClick={triggerHalted}
          className={`kbd-key cursor-pointer ${pressIdx === 2 ? 'pressed' : ''}`}
          aria-label="Test second Escape key"
        >
          esc
        </button>
        <span className="ml-2 text-[12.5px] text-[#5E5A52]">or move your mouse</span>
      </div>
    </div>
  );
}
