/**
 * AudioWorklet PCM16 mono encoder for Gemini Live / OpenAI Realtime APIs.
 *
 * Served from same-origin `/pcm16-processor.js` (public/pcm16-processor.js)
 * so it loads cleanly under strict production CSP (`script-src 'self'; worker-src 'self'`).
 *
 * Official Gemini Live API spec requires:
 * - Raw 16-bit PCM, little-endian (`audio/pcm;rate=16000`)
 * - Mono (1 channel), 16 kHz sample rate
 */

export const PCM16_WORKLET_NAME = 'aeio-pcm16-processor';
export const PCM16_WORKLET_URL = '/pcm16-processor.js';

/**
 * Registers the same-origin PCM16 AudioWorkletProcessor on `audioCtx`.
 * Throws/returns false only when `AudioWorklet` is unavailable in the runtime.
 */
export async function registerPcm16Worklet(audioCtx: AudioContext): Promise<boolean> {
  if (
    typeof AudioWorkletNode === 'undefined' ||
    !audioCtx.audioWorklet ||
    typeof audioCtx.audioWorklet.addModule !== 'function'
  ) {
    return false;
  }

  await audioCtx.audioWorklet.addModule(PCM16_WORKLET_URL);
  return true;
}
