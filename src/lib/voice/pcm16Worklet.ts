/**
 * AudioWorklet PCM16 mono encoder for Gemini Live / OpenAI Realtime APIs.
 *
 * Official Gemini Live API spec requires:
 * - Raw 16-bit PCM, little-endian (`audio/pcm;rate=16000`)
 * - Mono (1 channel), 16 kHz sample rate
 */

export const PCM16_WORKLET_NAME = 'aeio-pcm16-processor';

export const PCM16_WORKLET_SOURCE = `
class AeioPcm16Processor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const channelData = input[0];
    if (!channelData || !channelData.length) return true;

    const pcm16 = new Int16Array(channelData.length);
    for (let i = 0; i < channelData.length; i++) {
      const s = Math.max(-1, Math.min(1, channelData[i]));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }

    this.port.postMessage(pcm16.buffer, [pcm16.buffer]);
    return true;
  }
}
registerProcessor('${PCM16_WORKLET_NAME}', AeioPcm16Processor);
`;

/**
 * Registers the PCM16 AudioWorkletProcessor on `audioCtx` via an ephemeral Blob URL.
 * Returns true when `AudioWorklet` is supported and registered cleanly.
 */
export async function registerPcm16Worklet(audioCtx: AudioContext): Promise<boolean> {
  if (
    typeof AudioWorkletNode === 'undefined' ||
    !audioCtx.audioWorklet ||
    typeof audioCtx.audioWorklet.addModule !== 'function' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }

  const blob = new Blob([PCM16_WORKLET_SOURCE], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  try {
    await audioCtx.audioWorklet.addModule(url);
    return true;
  } finally {
    URL.revokeObjectURL(url);
  }
}
