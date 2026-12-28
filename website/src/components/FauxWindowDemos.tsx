import React, { useEffect, useState } from 'react';
import { emitGlobalHalt, emitGlobalResume } from '@/lib/links';

function WindowFrame({
  title,
  toolbar,
  children,
}: {
  title?: string;
  toolbar?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className="w-full overflow-hidden rounded-[16px] border border-[#E6E2DA] bg-white text-[#181715]"
      style={{
        boxShadow:
          '0 30px 70px -28px rgba(24, 23, 21, 0.16), 0 8px 22px -10px rgba(24, 23, 21, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.95)',
      }}
    >
      <div className="relative flex h-11 items-center justify-between border-b border-[#ECE9E2] bg-[#FAF9F7] px-4">
        <div className="flex flex-shrink-0 items-center gap-[7px]">
          <span
            aria-hidden="true"
            className="h-3 w-3 rounded-full bg-[#FF5F57]"
            style={{ boxShadow: 'inset 0 0 0 0.5px rgba(0, 0, 0, 0.14)' }}
          />
          <span
            aria-hidden="true"
            className="h-3 w-3 rounded-full bg-[#FEBC2E]"
            style={{ boxShadow: 'inset 0 0 0 0.5px rgba(0, 0, 0, 0.14)' }}
          />
          <span
            aria-hidden="true"
            className="h-3 w-3 rounded-full bg-[#28C840]"
            style={{ boxShadow: 'inset 0 0 0 0.5px rgba(0, 0, 0, 0.14)' }}
          />
        </div>

        {toolbar ? (
          <div className="mx-3 flex min-w-0 flex-1 justify-center">{toolbar}</div>
        ) : (
          <span className="pointer-events-none absolute inset-x-0 mx-auto w-fit max-w-[58%] truncate font-mono text-[11px] text-[#8A857C]">
            {title}
          </span>
        )}

        <div className="w-[46px] flex-shrink-0" aria-hidden="true" />
      </div>
      <div className="p-5 sm:p-6 md:p-7">{children}</div>
    </div>
  );
}

const TRACK_DURATION_SEC = 236; // 3:56

export function VoiceDemo() {
  const [volume, setVolume] = useState(50);
  const [playing, setPlaying] = useState(true);
  const [progress, setProgress] = useState(84); // seconds into 3:56

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setProgress((p) => (p >= TRACK_DURATION_SEC ? 0 : p + 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [playing]);

  const fmt = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <WindowFrame title="Spotify">
      {/* Authentic dark slim Aeio notch pill */}
      <div
        className="mx-auto mb-6 flex w-fit max-w-full items-center gap-3 rounded-full bg-[#181715] px-4 py-2 text-[#F6F4EF]"
        style={{
          boxShadow: '0 10px 26px -12px rgba(24, 23, 21, 0.45), inset 0 1px 0 rgba(255,255,255,0.12)',
        }}
      >
        <img src="/logo-mark.png" alt="Aeio" className="h-3.5 w-auto flex-shrink-0 object-contain" />
        <div className="flex h-3.5 flex-shrink-0 items-center gap-[2.5px]">
          {[0.45, 0.9, 0.65, 1, 0.55, 0.8].map((h, i) => (
            <span
              key={i}
              className="block w-[2px] rounded-full bg-[#34D399]"
              style={{
                height: playing ? `${Math.round(h * 13)}px` : '3px',
                animation: playing ? `voicePulse 1.15s ease-in-out ${i * 95}ms infinite` : 'none',
              }}
            />
          ))}
        </div>
        <span className="truncate text-[12px] text-white/92">
          “{playing ? `Play Nallaru Po · Volume ${volume}%` : `Paused · Volume ${volume}%`}”
        </span>
      </div>

      {/* Elevated minimalist player card */}
      <div className="flex flex-col gap-5 rounded-[14px] border border-[#ECE9E2] bg-[#FAF9F6] p-5 sm:flex-row sm:items-center sm:p-6">
        {/* Nallaru Po — Dude album artwork */}
        <div
          className="relative h-28 w-28 flex-shrink-0 overflow-hidden rounded-[12px] bg-[#141715] sm:h-[124px] sm:w-[124px]"
          style={{
            boxShadow:
              '0 16px 32px -14px rgba(20, 23, 21, 0.42), inset 0 0 0 1px rgba(0, 0, 0, 0.08)',
          }}
        >
          <img
            src="/nallaru-po-cover.jpg"
            alt="Nallaru Po from Dude album cover"
            className="h-full w-full object-cover"
            decoding="async"
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="eyebrow text-[9.5px]">Now Playing</p>
              <h3 className="mt-1 truncate text-[22px] font-semibold tracking-[-0.025em] text-[#181715]">
                Nallaru Po
              </h3>
              <p className="truncate text-[13px] text-[#5E5A52]">Sai Abhyankkar · Dude</p>
            </div>

            {/* Play / Pause circular tactile control */}
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              aria-label={playing ? 'Pause demo track' : 'Play demo track'}
              className="flex h-10 w-10 flex-shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#181715] text-white shadow-[0_8px_20px_-8px_rgba(24,23,21,0.45)] transition-transform hover:scale-105 active:scale-95"
            >
              {playing ? (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="6" y="5" width="4" height="14" rx="1" />
                  <rect x="14" y="5" width="4" height="14" rx="1" />
                </svg>
              ) : (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" className="ml-0.5" aria-hidden="true">
                  <polygon points="6,4 20,12 6,20" />
                </svg>
              )}
            </button>
          </div>

          {/* Interactive track timeline */}
          <div className="mt-4">
            <div className="h-[3px] w-full overflow-hidden rounded-full bg-[#E3DFD6]">
              <div
                className="h-full rounded-full bg-[#0E934E] transition-[width] duration-300"
                style={{ width: `${(progress / TRACK_DURATION_SEC) * 100}%` }}
              />
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-[10px] text-[#8A857C] tabular-nums">
              <span>{fmt(progress)}</span>
              <span>3:56</span>
            </div>
          </div>

          {/* Live volume slider synced with notch above */}
          <div className="mt-3 flex items-center gap-2.5">
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#5E5A52"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              {volume > 0 && <path d="M15.5 8.5a5 5 0 0 1 0 7" />}
              {volume > 50 && <path d="M19 5a10 10 0 0 1 0 14" />}
            </svg>
            <input
              type="range"
              min={0}
              max={100}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="Adjust demo volume"
              className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-[#DDD9CE] accent-[#0E934E]"
            />
            <span className="tabular-nums w-9 text-right font-mono text-[11px] font-medium text-[#181715]">
              {volume}%
            </span>
          </div>
        </div>
      </div>
    </WindowFrame>
  );
}

export function ScreenSummaryDemo() {
  const [checked, setChecked] = useState<number[]>([0]);

  const toggleItem = (idx: number) => {
    setChecked((prev) => (prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]));
  };

  return (
    <WindowFrame
      toolbar={
        <div className="flex w-full max-w-[300px] items-center justify-center gap-1.5 rounded-[7px] border border-[#E6E2DA] bg-white px-3 py-1 font-mono text-[10.5px] text-[#5E5A52]">
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <rect x="4" y="11" width="16" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
          <span className="truncate">weekendguide.example/bengaluru</span>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
        {/* Clean editorial article page */}
        <div className="md:col-span-7">
          <p className="eyebrow text-[9.5px]">Weekend Guide</p>
          <h3
            className="mt-2 text-[22px] font-medium leading-[1.2] tracking-[-0.022em] text-[#181715]"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            Quiet Cafés &amp; Morning Walks for Saturday
          </h3>
          <div className="mt-3 space-y-2.5 text-[13.5px] leading-[1.62] text-[#5E5A52]">
            <p>
              Start early around <span className="bg-[#EEF4F0] px-1 text-[#181715]">Cubbon Park</span>{' '}
              — gates open at 6 AM and the shaded bamboo trail stays cool through mid-morning.
            </p>
            <p>
              <span className="bg-[#EEF4F0] px-1 text-[#181715]">Third Wave</span> on Church Street
              has quiet corner tables before 10 AM. For an airy lunch terrace, reserve{' '}
              <span className="bg-[#EEF4F0] px-1 text-[#181715]">Araku</span> upstairs before
              12:30 PM.
            </p>
          </div>
          <p className="mt-4 font-mono text-[10px] text-[#8A857C]">
            Read live via <span className="kbd-key-sm">Cmd</span>{' '}
            <span className="kbd-key-sm">Shift</span> <span className="kbd-key-sm">O</span>
          </p>
        </div>

        {/* Crisp interactive Aeio summary panel */}
        <div
          className="rounded-[12px] border border-[#E6E2DA] bg-[#FAF9F6] p-4 md:col-span-5"
          style={{ boxShadow: '0 8px 24px -16px rgba(24,23,21,0.12)' }}
        >
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[#0A703B]">
              <img src="/logo-mark.png" alt="" className="h-3 w-auto" />
              <span>Distilled</span>
            </div>
            <span className="font-mono text-[9.5px] text-[#8A857C]">3 spots</span>
          </div>
          <ol className="space-y-2">
            {[
              { name: 'Cubbon Park', note: 'Shaded walk from 6 AM' },
              { name: 'Third Wave', note: 'Quiet coffee before 10 AM' },
              { name: 'Araku', note: 'Terrace lunch · book early' },
            ].map((spot, idx) => {
              const done = checked.includes(idx);
              return (
                <li key={spot.name}>
                  <button
                    type="button"
                    onClick={() => toggleItem(idx)}
                    className="flex w-full cursor-pointer items-start gap-2.5 rounded-[9px] border border-[#ECE9E2] bg-white px-3 py-2.5 text-left transition-colors hover:border-[#D2CEC4]"
                  >
                    <span
                      className={
                        done
                          ? 'mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-[#0E934E] text-white'
                          : 'mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full border border-[#CFCBC0] bg-white'
                      }
                    >
                      {done && (
                        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" aria-hidden="true">
                          <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                    </span>
                    <span className="min-w-0">
                      <span
                        className={
                          done
                            ? 'block text-[12.5px] font-medium text-[#8A857C] line-through'
                            : 'block text-[12.5px] font-medium text-[#181715]'
                        }
                      >
                        {spot.name}
                      </span>
                      <span className="block text-[11px] text-[#8A857C]">{spot.note}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </WindowFrame>
  );
}

export function MailRewriteDemo() {
  const [polished, setPolished] = useState(true);
  const [sendPrompt, setSendPrompt] = useState(false);

  return (
    <WindowFrame title="New Message — Mail">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#ECE9E2] pb-4">
        <div className="space-y-1.5 text-[13px] text-[#5E5A52]">
          <div className="flex items-center gap-2">
            <span className="text-[#8A857C]">To:</span>
            <span className="rounded-full border border-[#E6E2DA] bg-[#F6F4EF] px-2.5 py-0.5 text-[12px] font-medium text-[#181715]">
              Sarah Chen
            </span>
          </div>
          <div>
            <span className="text-[#8A857C]">Subject:</span>{' '}
            <span className="font-medium text-[#181715]">Coffee tomorrow?</span>
          </div>
        </div>
        <div className="inline-flex rounded-full border border-[#E6E2DA] bg-[#F6F4EF] p-0.5">
          <button
            type="button"
            onClick={() => {
              setPolished(false);
              setSendPrompt(false);
            }}
            className={
              !polished
                ? 'cursor-pointer rounded-full bg-white px-3 py-1 text-[12px] font-medium text-[#181715] shadow-[0_1px_3px_rgba(24,23,21,0.08)]'
                : 'cursor-pointer rounded-full px-3 py-1 text-[12px] text-[#5E5A52] hover:text-[#181715]'
            }
          >
            Rough draft
          </button>
          <button
            type="button"
            onClick={() => {
              setPolished(true);
              setSendPrompt(false);
            }}
            className={
              polished
                ? 'cursor-pointer rounded-full bg-white px-3 py-1 text-[12px] font-medium text-[#0A703B] shadow-[0_1px_3px_rgba(24,23,21,0.08)]'
                : 'cursor-pointer rounded-full px-3 py-1 text-[12px] text-[#5E5A52] hover:text-[#181715]'
            }
          >
            Polished
          </button>
        </div>
      </div>

      <div className="min-h-[146px] text-[15.5px] leading-[1.68] text-[#181715]">
        {polished ? (
          <div key="clean" style={{ animation: 'gentleFadeUp 240ms ease' }}>
            <p>Hi Sarah,</p>
            <p className="mt-3">
              I won&apos;t be able to make tomorrow morning —{' '}
              <span className="border-b border-[#0E934E]/50 bg-[#EEF4F0]/65 px-0.5">
                would 4:00 PM work instead?
              </span>{' '}
              Looking forward to catching up.
            </p>
            <p className="mt-3">Best, Maya</p>
          </div>
        ) : (
          <p
            key="rough"
            className="inline rounded-[6px] bg-[#F2F0EA] px-2.5 py-1 text-[#5E5A52]"
            style={{ animation: 'gentleFadeUp 240ms ease' }}
          >
            hey sarah cant make it tmrw morning. busy with work. can we do 4pm instead pls?
          </p>
        )}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#ECE9E2] pt-4 text-[12px]">
        {sendPrompt ? (
          <div className="flex w-full items-center justify-between gap-3 rounded-[10px] border border-[#E6E2DA] bg-[#FAF9F6] px-3.5 py-2.5">
            <span className="font-medium text-[#181715]">Send email to Sarah Chen?</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSendPrompt(false)}
                className="btn-secondary cursor-pointer rounded-[6px] px-3 py-1 text-[11.5px] font-medium"
              >
                Keep editing
              </button>
              <span className="rounded-[6px] bg-[#EEF4F0] px-2.5 py-1 font-mono text-[10.5px] text-[#0A703B]">
                Paused safely
              </span>
            </div>
          </div>
        ) : (
          <>
            <span className="text-[#8A857C]">
              {polished ? 'Rewritten in place · Undo anytime' : 'Click Polished to preview rewrite'}
            </span>
            <button
              type="button"
              onClick={() => setSendPrompt(true)}
              className="btn-primary cursor-pointer rounded-[7px] px-3.5 py-1.5 text-[12px] font-medium"
            >
              Send (asks first)
            </button>
          </>
        )}
      </div>
    </WindowFrame>
  );
}

export function SafetyControlDemo() {
  const [decision, setDecision] = useState<'pending' | 'cancelled' | 'confirmed'>('pending');
  const [halted, setHalted] = useState(false);

  useEffect(() => {
    const onHalt = () => setHalted(true);
    const onResume = () => setHalted(false);
    window.addEventListener('aeio:halt', onHalt);
    window.addEventListener('aeio:resume', onResume);
    return () => {
      window.removeEventListener('aeio:halt', onHalt);
      window.removeEventListener('aeio:resume', onResume);
    };
  }, []);

  return (
    <WindowFrame title="Safety Gate">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Authentic elevated confirmation modal */}
        <div
          className="rounded-[12px] border border-[#E6E2DA] bg-white p-5"
          style={{ boxShadow: '0 12px 30px -18px rgba(24, 23, 21, 0.16)' }}
        >
          <div className="mb-3 inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#E6E2DA] bg-[#F6F4EF]">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#181715" strokeWidth="2" aria-hidden="true">
              <rect x="4" y="11" width="16" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
          </div>
          <h4 className="text-[15px] font-semibold tracking-[-0.015em] text-[#181715]">
            Confirm booking at Olive &amp; Pine?
          </h4>
          <p className="mt-1.5 text-[13px] leading-[1.52] text-[#5E5A52]">
            Pauses before booking, sending messages, deleting files, or paying.
          </p>
          {decision === 'pending' ? (
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setDecision('cancelled')}
                className="btn-secondary flex-1 cursor-pointer rounded-[7px] py-2 text-[12.5px] font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setDecision('confirmed')}
                className="btn-primary flex-1 cursor-pointer rounded-[7px] py-2 text-[12.5px] font-medium"
              >
                Confirm
              </button>
            </div>
          ) : (
            <div className="mt-4 flex items-center justify-between rounded-[7px] border border-[#E6E2DA] bg-[#FAF9F6] px-3 py-2 text-[12px]">
              <span className={decision === 'confirmed' ? 'font-medium text-[#0A703B]' : 'text-[#5E5A52]'}>
                {decision === 'confirmed' ? 'Approved once' : 'Cancelled — nothing sent'}
              </span>
              <button
                type="button"
                onClick={() => setDecision('pending')}
                className="cursor-pointer font-mono text-[11px] text-[#8A857C] underline underline-offset-2 hover:text-[#181715]"
              >
                Reset
              </button>
            </div>
          )}
        </div>

        {/* Redaction & live synced Esc x 2 */}
        <div className="flex flex-col justify-between gap-3.5">
          <div className="rounded-[12px] border border-[#E6E2DA] bg-[#FAF9F6] p-4">
            <p className="eyebrow mb-2.5 text-[9.5px]">Masked before send</p>
            <div className="flex items-center justify-between rounded-[8px] bg-[#181715] px-3.5 py-2.5 text-[12.5px] text-white">
              <span className="inline-flex items-center gap-2">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                Password hidden
              </span>
              <span className="font-mono text-[10px] text-[#34D399]">Masked</span>
            </div>
            <div className="mt-2 flex items-center justify-between rounded-[8px] bg-[#181715] px-3.5 py-2.5 text-[12.5px] text-white">
              <span>Login code banner</span>
              <span className="font-mono text-[10px] text-white/55">OTP</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-[12px] border border-[#E6E2DA] bg-white px-4 py-3">
            <span className="inline-flex items-center gap-2 text-[12.5px] text-[#5E5A52]">
              <span
                className={
                  halted
                    ? 'h-1.5 w-1.5 rounded-full bg-[#181715]'
                    : 'h-1.5 w-1.5 rounded-full bg-[#0E934E]'
                }
              />
              {halted ? (
                <button
                  type="button"
                  onClick={() => emitGlobalResume()}
                  className="cursor-pointer font-medium text-[#181715] underline underline-offset-2"
                >
                  Halted · Resume
                </button>
              ) : (
                'Instant stop'
              )}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => emitGlobalHalt()}
                className="kbd-key cursor-pointer !min-w-[44px] !px-2.5 !py-1.5 !text-[11px]"
                aria-label="Test Escape stop"
              >
                esc
              </button>
              <button
                type="button"
                onClick={() => emitGlobalHalt()}
                className="kbd-key cursor-pointer !min-w-[44px] !px-2.5 !py-1.5 !text-[11px]"
                aria-label="Test second Escape stop"
              >
                esc
              </button>
            </div>
          </div>
        </div>
      </div>
    </WindowFrame>
  );
}
