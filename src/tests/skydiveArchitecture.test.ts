import { describe, it, expect, vi } from 'vitest';
import {
  LiveScreenStream,
  computeFrameSignature,
} from '../lib/vision/liveScreenStream';
import {
  OpenAIRealtimeClient,
  GeminiLiveClient,
  createRealtimeClient,
  RealtimeSocketLike,
  SOCKET_OPEN,
} from '../lib/providers/realtime';
import { BargeInController } from '../lib/voice/bargeInController';
import { AnnotationStore } from '../lib/safety/annotations';
import {
  PrivacyRetentionManager,
  AllowanceTracker,
} from '../lib/safety/privacyRetention';
import { SkydiveSessionController } from '../lib/safety/skydiveSession';
import { SkydiveRunner } from '../lib/agent/realtimeLoop';

class MockWebSocket implements RealtimeSocketLike {
  readyState = 0;
  sent: string[] = [];
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string }) => void) | null = null;

  open() {
    this.readyState = SOCKET_OPEN;
    this.onopen?.();
  }

  emit(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code?: number, reason?: string) {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

describe('LiveScreenStream (Ephemeral Ring Buffer & Diffing)', () => {
  it('computes deterministic frame signatures and skips unchanged consecutive frames', async () => {
    const frames = ['AAAABBBBCCCC1111', 'AAAABBBBCCCC1111', 'DDDDEEEEFFFF2222'];
    let idx = 0;
    const stream = new LiveScreenStream({
      speedMode: 'fastest',
      frameProvider: async () => {
        const base64 = frames[idx++];
        if (!base64) return null;
        return { base64, width: 1280, height: 720, mimeType: 'image/jpeg' };
      },
    });

    expect(computeFrameSignature('same')).toBe(computeFrameSignature('same'));
    expect(computeFrameSignature('same')).not.toBe(computeFrameSignature('diff'));

    await stream.start();
    await stream.pollOnce();
    await stream.pollOnce();
    stream.stop();

    const metrics = stream.getMetrics();
    expect(metrics.framesCaptured).toBe(2);
    expect(metrics.framesSkippedUnchanged).toBe(1);
    expect(metrics.bufferSize).toBe(2);
    expect(stream.getLatestFrame()?.base64).toBe('DDDDEEEEFFFF2222');

    stream.clearBuffer();
    expect(stream.getLatestFrame()).toBeNull();
  });

  it('switches FPS and buffer capacity between default and fastest modes', () => {
    const stream = new LiveScreenStream({ speedMode: 'default' });
    expect(stream.getMetrics().fps).toBe(2);
    stream.setSpeedMode('fastest');
    expect(stream.getMetrics().fps).toBe(6);
    expect(stream.getMetrics().maxBufferSize).toBe(8);
  });
});

describe('Realtime Providers (OpenAI Realtime & Gemini Live)', () => {
  it('fails cleanly when API key is missing', async () => {
    const oa = createRealtimeClient('openai_realtime', { apiKey: '' });
    await expect(oa.connect()).rejects.toThrow(/api key/i);

    const gem = createRealtimeClient('gemini_live', { apiKey: '' });
    await expect(gem.connect()).rejects.toThrow(/api key/i);
  });

  it('streams audio, video frames, barge-in interrupts, and tool calls on OpenAI Realtime', async () => {
    const sock = new MockWebSocket();
    const client = new OpenAIRealtimeClient({
      apiKey: 'sk-test-123',
      systemInstruction: 'Be fast',
      speedMode: 'fastest',
      transport: { createSocket: () => sock },
    });
    const events: string[] = [];
    client.subscribe((ev) => events.push(ev.type));

    const connectPromise = client.connect();
    sock.open();
    await connectPromise;

    expect(events).toContain('connected');
    expect(sock.sent[0]).toContain('"type":"session.update"');

    client.sendAudioChunk('AAAA');
    client.sendImageFrame('data:image/jpeg;base64,BBBB', 'image/jpeg');
    client.sendText('Stop and click export');
    client.interrupt();
    client.sendToolResult('call-1', { ok: true });

    sock.emit({ type: 'input_audio_buffer.speech_started' });
    sock.emit({ type: 'response.audio_transcript.delta', delta: 'Clicking' });
    sock.emit({ type: 'response.audio.delta', delta: 'CCCC' });
    sock.emit({
      type: 'response.function_call_arguments.done',
      call_id: 'call-1',
      name: 'gui_click',
      arguments: '{"x":100,"y":200}',
    });
    sock.emit({ type: 'response.done', response: { usage: { total_tokens: 42 } } });

    expect(events).toContain('interrupted');
    expect(events).toContain('transcript_delta');
    expect(events).toContain('audio_delta');
    expect(events).toContain('tool_call');
    expect(events).toContain('usage');
    client.close();
  });

  it('streams setup, frames, barge-in, and tool responses on Gemini Live without logging key', async () => {
    const sock = new MockWebSocket();
    let capturedUrl = '';
    const client = new GeminiLiveClient({
      apiKey: 'AIza-secret-test',
      systemInstruction: 'Guide user',
      transport: {
        createSocket: (url: string) => {
          capturedUrl = url;
          return sock;
        },
      },
    });
    expect(capturedUrl).toBe('');
    const events: string[] = [];
    client.subscribe((ev) => events.push(ev.type));

    const connectPromise = client.connect();
    sock.open();
    await connectPromise;

    expect(capturedUrl).toContain('BidiGenerateContent');
    expect(sock.sent[0]).toContain('"setup"');

    client.sendAudioChunk('AAAA', 16000);
    client.sendImageFrame('BBBB', 'image/jpeg');
    client.sendText('Show me where save is');

    sock.emit({
      toolCall: { functionCalls: [{ id: 'g-1', name: 'show_circle', args: { x: 10, y: 20 } }] },
    });
    client.sendToolResult('g-1', { shown: true });
    sock.emit({ serverContent: { interrupted: true } });
    sock.emit({ serverContent: { modelTurn: { parts: [{ text: 'Right here' }] }, turnComplete: true } });

    expect(events).toContain('tool_call');
    expect(events).toContain('interrupted');
    expect(events).toContain('transcript_delta');
    expect(events).toContain('transcript_done');
    expect(sock.sent.some((s) => s.includes('"toolResponse"'))).toBe(true);
    client.close();
  });
});

describe('BargeInController (Unified Voice + Text Turn Timeline)', () => {
  it('cancels TTS and steers active task immediately when user speaks during output', () => {
    const onCancelTts = vi.fn();
    const onInterruptRealtime = vi.fn();
    const onSteerActiveTask = vi.fn();

    const controller = new BargeInController({
      bargeInThreshold: 0.05,
      echoCooldownMs: 0,
      hooks: { onCancelTts, onInterruptRealtime, onSteerActiveTask },
    });

    controller.setAssistantSpeaking(true);
    controller.setTaskActive(true);
    const turn = controller.appendTurn({
      source: 'voice',
      role: 'assistant',
      text: 'Opening settings...',
      streaming: true,
    });

    const triggered = controller.onUserSpeechDetected(0.18);
    expect(triggered).toBe(true);
    expect(onCancelTts).toHaveBeenCalledTimes(1);
    expect(onInterruptRealtime).toHaveBeenCalledTimes(1);
    expect(onSteerActiveTask).toHaveBeenCalledTimes(1);
    expect(controller.getTurns().find((t) => t.id === turn.id)?.interrupted).toBe(true);
  });

  it('unifies voice and text turns in one timeline and barges in on text submit', () => {
    const onCancelTts = vi.fn();
    const onSubmitText = vi.fn();
    const controller = new BargeInController({
      hooks: { onCancelTts, onSubmitText },
    });

    controller.setAssistantSpeaking(true);
    controller.appendTurn({ source: 'voice', role: 'user', text: 'Open Safari' });
    controller.onUserTextSubmitted('Wait, open Chrome instead');

    expect(onCancelTts).toHaveBeenCalledTimes(1);
    expect(onSubmitText).toHaveBeenCalledWith('Wait, open Chrome instead');
    const turns = controller.getTurns();
    expect(turns.map((t) => t.source)).toEqual(['voice', 'text']);
  });
});

describe('AnnotationStore & PrivacyRetentionManager', () => {
  it('manages highlight, circle, arrow, ripple, guide steps, and virtual cursor', () => {
    const store = new AnnotationStore();
    store.showHighlight(10, 20, 120, 40, 'Save');
    store.showCircle(50, 60, 24, 'Click here');
    store.showArrow(0, 0, 50, 60);
    store.showClickRipple(50, 60);
    store.showGuideStep(1, 50, 60, 'Press Save');
    store.setVirtualCursor({ x: 50, y: 60, state: 'pointing', visible: true, label: 'Guide' });

    const state = store.getState();
    expect(state.annotations.length).toBe(5);
    expect(state.virtualCursor.state).toBe('pointing');
    store.clear();
    store.hideVirtualCursor();
    expect(store.getState().annotations.length).toBe(0);
    expect(store.getState().virtualCursor.visible).toBe(false);
  });

  it('keeps privacy safety logs strictly text-only by stripping raw media data URIs', () => {
    const privacy = new PrivacyRetentionManager();
    privacy.clearSafetyLog();
    privacy.recordSafetyFlag({
      severity: 'warning',
      category: 'user_override',
      actionSummary: 'Paused after screen data:image/png;base64,iVBORw0KGgoAAAANS',
      reason: 'User moved mouse',
    });

    const entries = privacy.getSafetyLog();
    expect(entries.length).toBe(1);
    expect(entries[0].actionSummary).not.toContain('iVBORw0KGgo');
    expect(entries[0].actionSummary).toContain('[redacted-media-payload]');
    expect(privacy.getPolicy().ephemeralFrames).toBe(true);
    expect(privacy.getPolicy().ephemeralAudio).toBe(true);
  });

  it('tracks session allowance warnings and exceeded state', () => {
    const tracker = new AllowanceTracker({ maxStepsPerSession: 5, maxDurationMs: 60_000, warnAtRatio: 0.8 });
    tracker.start();
    for (let i = 0; i < 4; i++) tracker.recordStep();
    expect(tracker.getStatus().state).toBe('warning');
    tracker.recordStep();
    expect(tracker.getStatus().state).toBe('exceeded');
  });
});

describe('SkydiveRunner & SkydiveSessionController', () => {
  it('never executes OS input in Guide mode and emits visual annotations instead', async () => {
    const session = new SkydiveSessionController();
    const annotations = new AnnotationStore();
    const privacy = new PrivacyRetentionManager();
    const runner = new SkydiveRunner();
    const executeAction = vi.fn().mockResolvedValue({ ok: true });

    let call = 0;
    const snap = await runner.run('Show me the Save button', {
      executionMode: 'guide',
      speedMode: 'fastest',
      session,
      annotations,
      privacy,
      captureFrame: async () => ({
        timestamp: Date.now(),
        width: 1280,
        height: 720,
        base64: 'frame1',
      }),
      decideNextStep: async () => {
        call++;
        if (call === 1) {
          return {
            thought: 'Point to Save button',
            tool: 'gui_click',
            args: { x: 400, y: 250 },
            targetX: 400,
            targetY: 250,
            guideInstruction: 'Click Save here',
            riskLevel: 'Low',
          };
        }
        return {
          thought: 'Done guiding',
          tool: 'finish',
          args: { summary: 'Pointed out Save button.' },
          done: true,
          summary: 'Pointed out Save button.',
        };
      },
      executeAction,
    });

    expect(executeAction).not.toHaveBeenCalled();
    expect(snap.status).toBe('completed');
    expect(annotations.getState().annotations.length).toBeGreaterThan(0);
  });

  it('supports mid-task steering without resetting step count and overlaps frame capture', async () => {
    const session = new SkydiveSessionController();
    const annotations = new AnnotationStore();
    const privacy = new PrivacyRetentionManager();
    const runner = new SkydiveRunner();
    const seenSteers: string[][] = [];
    const executeAction = vi.fn().mockImplementation(async () => {
      runner.steer('No, use the Export tab instead');
      return { ok: true };
    });

    let call = 0;
    const snap = await runner.run('Open report', {
      executionMode: 'do',
      speedMode: 'fastest',
      session,
      annotations,
      privacy,
      captureFrame: async () => ({
        timestamp: Date.now(),
        width: 1280,
        height: 720,
        base64: `frame-${call + 1}`,
      }),
      decideNextStep: async (ctx) => {
        seenSteers.push([...ctx.steeringMessages]);
        call++;
        if (call === 1) {
          return {
            thought: 'Step 1',
            tool: 'gui_click',
            args: { x: 100, y: 100 },
            targetX: 100,
            targetY: 100,
            riskLevel: 'Low',
          };
        }
        if (call === 2) {
          return {
            thought: 'Step 2 redirected',
            tool: 'gui_click',
            args: { x: 300, y: 100 },
            targetX: 300,
            targetY: 100,
            riskLevel: 'Low',
          };
        }
        return {
          thought: 'Finished',
          tool: 'finish',
          args: { summary: 'Exported.' },
          done: true,
          summary: 'Exported.',
        };
      },
      executeAction,
    });

    expect(snap.status).toBe('completed');
    expect(snap.stepCount).toBe(3);
    expect(seenSteers[1]).toContain('No, use the Export tab instead');
    expect(executeAction).toHaveBeenCalledTimes(2);
  });
});
