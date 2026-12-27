import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  globalRealtimeDuplexSession,
  MISSING_REALTIME_KEY_MESSAGE,
} from '../lib/voice/realtimeSession';
import * as ipc from '../lib/ipc';
import chatInputSrc from '../components/chat/ChatInput.tsx?raw';
import voiceHudSrc from '../components/chat/VoiceHUD.tsx?raw';
import notchSrc from '../components/chat/DynamicIslandNotchWindow.tsx?raw';

describe('Voice button wiring audit — zero dead SpeechRecognition or silent buttons', () => {
  beforeEach(() => {
    globalRealtimeDuplexSession.stop();
  });

  it('Composer mic button (ChatInput.tsx) opens VoiceHUD', () => {
    expect(chatInputSrc).toContain('onClick={() => toggleVoiceHUD()}');
    expect(chatInputSrc).not.toContain('globalVoiceEngine.startListening');
  });

  it('VoiceHUD Live Duplex toggle and Waveform Orb both connect to globalRealtimeDuplexSession and never call dead voiceEngine.startListening', () => {
    expect(voiceHudSrc).not.toContain('globalVoiceEngine.startListening');
    expect(voiceHudSrc).not.toContain('globalVoiceEngine.stopListening');
    expect(voiceHudSrc).toContain('globalRealtimeDuplexSession.start()');
    expect(voiceHudSrc).toContain('handleToggleDuplex');
    expect(voiceHudSrc).toContain('role="alert"');
    expect(voiceHudSrc).toContain('duplexState.error');
  });

  it('VoiceHUD Wake-Word button has been removed from UI', () => {
    expect(voiceHudSrc).not.toContain('aria-label="Toggle Wake Word"');
    expect(voiceHudSrc).not.toContain('onClick={toggleWakeWord}');
  });

  it('DynamicIslandNotchWindow mic button connects to globalRealtimeDuplexSession and surfaces errors', () => {
    expect(notchSrc).not.toContain('globalVoiceEngine.startListening');
    expect(notchSrc).not.toContain('globalVoiceEngine.stopListening');
    expect(notchSrc).toContain('globalRealtimeDuplexSession.start()');
    expect(notchSrc).toContain("emitSharedMessage('assistant', after.error)");
    expect(notchSrc).toContain('setFeedback(after.error)');
  });

  it('DynamicIslandNotchWindow Wake-Word button has been removed from UI', () => {
    expect(notchSrc).not.toContain('aria-label="Toggle Wake Word"');
    expect(notchSrc).not.toContain('onClick={toggleWakeWord}');
  });

  it('globalRealtimeDuplexSession.start() surfaces a clear error message when API key is missing', async () => {
    const hasKeySpy = vi.spyOn(ipc, 'hasApiKey').mockResolvedValue(false);
    const getKeySpy = vi.spyOn(ipc, 'getApiKey').mockResolvedValue('');
    try {
      await globalRealtimeDuplexSession.start();
      const state = globalRealtimeDuplexSession.getState();
      expect(state.status).toBe('error');
      expect(state.error).toBe(MISSING_REALTIME_KEY_MESSAGE);
    } finally {
      hasKeySpy.mockRestore();
      getKeySpy.mockRestore();
    }
  });
});
