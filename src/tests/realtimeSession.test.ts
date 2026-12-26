import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  float32ToPcm16Base64,
  pcm16Base64ToFloat32,
  RealtimeDuplexSession,
  MISSING_REALTIME_KEY_MESSAGE,
} from '../lib/voice/realtimeSession';

vi.mock('../lib/ipc', async () => {
  const actual = await vi.importActual<typeof import('../lib/ipc')>('../lib/ipc');
  return {
    ...actual,
    hasApiKey: vi.fn().mockResolvedValue(false),
    getApiKey: vi.fn().mockResolvedValue(null),
  };
});

describe('RealtimeDuplexSession (Track 2 Full-Duplex Audio-to-Action)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('round-trips Float32 audio samples through PCM16 base64 cleanly', () => {
    const input = new Float32Array([0, 0.5, -0.5, 1.0, -1.0]);
    const b64 = float32ToPcm16Base64(input);
    expect(typeof b64).toBe('string');
    expect(b64.length).toBeGreaterThan(0);

    const output = pcm16Base64ToFloat32(b64);
    expect(output.length).toBe(input.length);
    for (let i = 0; i < input.length; i++) {
      expect(Math.abs(output[i] - input[i])).toBeLessThan(0.001);
    }
  });

  it('fails gracefully with actionable message when no OpenAI or Gemini key exists', async () => {
    const session = new RealtimeDuplexSession();
    const ok = await session.start();
    expect(ok).toBe(false);
    expect(session.getState().status).toBe('error');
    expect(session.getState().error).toBe(MISSING_REALTIME_KEY_MESSAGE);
    session.stop();
    expect(session.getState().status).toBe('idle');
  });

  it('supports mute toggle without closing session state', () => {
    const session = new RealtimeDuplexSession();
    session.setMuted(true);
    expect(session.getState().isMuted).toBe(true);
    session.setMuted(false);
    expect(session.getState().isMuted).toBe(false);
  });
});
