import { describe, it, expect, vi, beforeEach } from 'vitest';
import { groundElementOnScreen } from '../lib/agent/tools/guiVisionTool';
import { useSettingsStore } from '../stores/settingsStore';
import { RealtimeDuplexSession } from '../lib/voice/realtimeSession';
import { SkydiveRunner } from '../lib/agent/realtimeLoop';
import * as ipc from '../lib/ipc';
import * as providers from '../lib/providers';
import { globalLiveScreenStream } from '../lib/vision/liveScreenStream';
import { globalDispatchTracker } from '../lib/safety/dispatchTracker';
import {
  DEFAULT_OPENAI_REALTIME_MODEL,
  DEFAULT_GEMINI_LIVE_MODEL,
  OpenAIRealtimeClient,
  GeminiLiveClient,
  SOCKET_OPEN,
  RealtimeSocketLike,
} from '../lib/providers/realtime';

describe('M0.5 Batch B — Item 6: Pixel to logical point conversion per display', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSettingsStore.getState().setGroundingEndpointUrl('');
  });

  it('converts 2x Retina center pixel on secondary display (origin 1440,0) to logical points (2160,450)', async () => {
    const res = await groundElementOnScreen(
      'center button',
      {
        base64: 'fake',
        width: 2880,
        height: 1800,
        logicalWidth: 1440,
        logicalHeight: 900,
        originX: 1440,
        originY: 0,
        scaleFactor: 2,
      } as unknown as { filePath: string; base64: string; width: number; height: number }
    );

    expect(res.coordinate.x).toBe(2160);
    expect(res.coordinate.y).toBe(450);
  });
});

describe('M0.5 Batch B — Item 7: Strict element_index parsing (never default to 0)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects missing/invalid element_index in RealtimeDuplexSession instead of pressing 0', async () => {
    const axSpy = vi.spyOn(ipc, 'performAccessibilityAction').mockResolvedValue({
      success: true,
      action: 'AXPress',
      element_index: 0,
      message: 'ok',
    });
    const session = new RealtimeDuplexSession();
    const runTool = (session as unknown as {
      executeDefaultTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
    }).executeDefaultTool.bind(session);

    const missing = await runTool('ax_press', {});
    expect(missing).toMatchObject({ ok: false });
    const neg = await runTool('ax_press', { element_index: -2 });
    expect(neg).toMatchObject({ ok: false });
    const nan = await runTool('ax_press', { element_index: 'abc' });
    expect(nan).toMatchObject({ ok: false });
    expect(axSpy).not.toHaveBeenCalled();
  });

  it('passes snake_case element_index accurately in SkydiveRunner instead of defaulting to 0', async () => {
    const axSpy = vi.spyOn(ipc, 'performAccessibilityAction').mockResolvedValue({
      success: true,
      action: 'AXPress',
      element_index: 5,
      message: 'pressed',
    });
    const runner = new SkydiveRunner();
    let calls = 0;
    await runner.run('Press button 5', {
      executionMode: 'do',
      speedMode: 'fastest',
      captureFrame: async () => null,
      decideNextStep: async () => {
        calls++;
        if (calls === 1) {
          return {
            thought: 'Press element 5',
            tool: 'ax_press',
            args: { element_index: 5, action: 'AXPress' },
            riskLevel: 'Low',
          };
        }
        return { thought: 'Done', tool: 'finish', args: {}, done: true, summary: 'ok' };
      },
    });

    expect(axSpy).toHaveBeenCalledWith(5, 'AXPress');
  });
});

describe('M0.5 Batch B — Item 8: Start screen stream in SkydiveRunner and send image to model', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('starts globalLiveScreenStream on run and sends frame image to orchestrateChat', async () => {
    const startSpy = vi.spyOn(globalLiveScreenStream, 'start').mockResolvedValue(true);
    const stopSpy = vi.spyOn(globalLiveScreenStream, 'stop').mockResolvedValue();
    vi.spyOn(globalLiveScreenStream, 'getLatestFrame').mockReturnValue({
      id: 'f1',
      base64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      mimeType: 'image/jpeg',
      width: 2880,
      height: 1800,
      timestamp: Date.now(),
      signature: 'sig-1',
      sequence: 1,
      source: 'provider',
    });

    const chatSpy = vi.spyOn(providers, 'orchestrateChat').mockResolvedValue({
      content: '{"thought":"done","tool":"finish","args":{"summary":"ok"},"done":true}',
      providerId: 'openai',
      modelName: 'test',
      isLocal: false,
      taskType: 'planning',
    });

    const runner = new SkydiveRunner();
    await runner.run('Describe the screen', {
      executionMode: 'guide',
      speedMode: 'fastest',
    });

    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(chatSpy).toHaveBeenCalled();
    const sentMessages = chatSpy.mock.calls[0][0];
    expect(sentMessages[0].images?.length).toBeGreaterThan(0);
  });
});

describe('M0.5 Batch B — Item 9: Reject stale frames before dispatch', () => {
  it('refuses to dispatch an OS action when the observed frame is stale', async () => {
    const executeAction = vi.fn().mockResolvedValue({ ok: true });
    const runner = new SkydiveRunner();
    let calls = 0;

    const snap = await runner.run('Click stale button', {
      executionMode: 'do',
      speedMode: 'fastest',
      captureFrame: async () => ({
        timestamp: Date.now() - 10_000, // 10s stale!
        width: 1280,
        height: 720,
        base64: 'stale-frame',
      }),
      decideNextStep: async () => {
        calls++;
        if (calls === 1) {
          return {
            thought: 'Click old target',
            tool: 'gui_click',
            args: { x: 200, y: 200 },
            targetX: 200,
            targetY: 200,
            riskLevel: 'Low',
          };
        }
        return { thought: 'Done', tool: 'finish', args: {}, done: true, summary: 'stopped' };
      },
      executeAction,
    });

    expect(executeAction).not.toHaveBeenCalled();
    expect(snap.history[0]?.skippedReason).toMatch(/stale/i);
  });
});

describe('M0.5 Batch B — Item 10: Real before/after verification (else uncertain)', () => {
  it('marks disposition uncertain (never verified) when before/after frames are unchanged', async () => {
    globalDispatchTracker.clear();
    const runner = new SkydiveRunner();
    let calls = 0;

    await runner.run('Click inert button', {
      executionMode: 'do',
      speedMode: 'fastest',
      captureFrame: async () => ({
        timestamp: Date.now(),
        width: 1280,
        height: 720,
        hash: 'same-hash-123',
        base64: 'identical-frame',
      }),
      decideNextStep: async () => {
        calls++;
        if (calls === 1) {
          return {
            thought: 'Click inert spot',
            tool: 'gui_click',
            args: { x: 200, y: 200 },
            targetX: 200,
            targetY: 200,
            riskLevel: 'Low',
          };
        }
        return { thought: 'Done', tool: 'finish', args: {}, done: true, summary: 'ok' };
      },
      executeAction: async () => ({ ok: true }),
    });

    const recent = globalDispatchTracker.getRecent(5);
    const clickRec = recent.find((r) => r.tool === 'gui_click');
    expect(clickRec).toBeDefined();
    expect(clickRec?.disposition).toBe('uncertain');
    expect(clickRec?.verification).not.toBe('verified');
  });

  it('marks verified when target region changes between before and after frames', async () => {
    globalDispatchTracker.clear();
    const runner = new SkydiveRunner();
    let frameNum = 0;
    let calls = 0;

    await runner.run('Click active button', {
      executionMode: 'do',
      speedMode: 'fastest',
      captureFrame: async () => ({
        timestamp: Date.now(),
        width: 1280,
        height: 720,
        hash: `hash-${++frameNum}`,
        base64: `frame-${frameNum}`,
      }),
      regionDiffFn: async () => 0.12,
      decideNextStep: async () => {
        calls++;
        if (calls === 1) {
          return {
            thought: 'Click button',
            tool: 'gui_click',
            args: { x: 200, y: 200 },
            targetX: 200,
            targetY: 200,
            riskLevel: 'Low',
          };
        }
        return { thought: 'Done', tool: 'finish', args: {}, done: true, summary: 'ok' };
      },
      executeAction: async () => ({ ok: true }),
    });

    const recent = globalDispatchTracker.getRecent(5);
    const clickRec = recent.find((r) => r.tool === 'gui_click');
    expect(clickRec?.disposition).toBe('dispatched');
    expect(clickRec?.verification).toBe('verified');
  });
});

describe('M0.5 Batch B — Item 12: Updated OpenAI & Gemini realtime adapters + reconnect', () => {
  class FakeSocket implements RealtimeSocketLike {
    readyState = 0;
    sent: string[] = [];
    onopen: ((ev?: unknown) => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: ((ev?: unknown) => void) | null = null;
    onclose: ((ev?: { code?: number; reason?: string }) => void) | null = null;
    open() {
      this.readyState = SOCKET_OPEN;
      this.onopen?.();
    }
    emit(msg: unknown) {
      this.onmessage?.({ data: JSON.stringify(msg) });
    }
    send(data: string) {
      this.sent.push(data);
    }
    close(code?: number, reason?: string) {
      this.readyState = 3;
      this.onclose?.({ code, reason });
    }
  }

  it('uses GA OpenAI model, drops beta subprotocol, and handles GA output_audio events', async () => {
    expect(DEFAULT_OPENAI_REALTIME_MODEL).not.toBe('gpt-4o-realtime-preview');
    expect(DEFAULT_OPENAI_REALTIME_MODEL).toBe('gpt-realtime-2.1');

    let protocolsUsed: string[] | undefined;
    const sock = new FakeSocket();
    const client = new OpenAIRealtimeClient({
      apiKey: 'sk-test',
      transport: {
        createSocket: (_url, protocols) => {
          protocolsUsed = Array.isArray(protocols) ? protocols : protocols ? [protocols] : [];
          return sock;
        },
      },
    });
    const events: string[] = [];
    client.subscribe((e) => events.push(e.type));

    const p = client.connect();
    sock.open();
    await p;

    expect(protocolsUsed).not.toContain('openai-beta.realtime-v1');
    sock.emit({ type: 'response.output_audio.delta', delta: 'AAAA' });
    sock.emit({ type: 'response.output_audio_transcript.delta', delta: 'hi' });
    expect(events).toContain('audio_delta');
    expect(events).toContain('transcript_delta');
    client.close();
  });

  it('uses GA Gemini Live model, explicit realtimeInput.audio/video, and AUDIO-only default', async () => {
    expect(DEFAULT_GEMINI_LIVE_MODEL).not.toBe('models/gemini-2.0-flash-exp');
    expect(DEFAULT_GEMINI_LIVE_MODEL).toBe('models/gemini-live-1');

    const sock = new FakeSocket();
    const client = new GeminiLiveClient({
      apiKey: 'AIza-test',
      transport: { createSocket: () => sock },
    });
    const p = client.connect();
    sock.open();
    await p;

    const setup = JSON.parse(sock.sent[0]);
    expect(setup.setup.generationConfig.responseModalities).toEqual(['AUDIO']);

    client.sendAudioChunk('AAAA', 16000);
    const audioPayload = JSON.parse(sock.sent[1]);
    expect(audioPayload.realtimeInput.audio).toBeDefined();
    expect(audioPayload.realtimeInput.mediaChunks).toBeUndefined();

    client.sendImageFrame('BBBB', 'image/jpeg');
    const videoPayload = JSON.parse(sock.sent[2]);
    expect(videoPayload.realtimeInput.video).toBeDefined();
    expect(videoPayload.realtimeInput.mediaChunks).toBeUndefined();
    client.close();
  });
});
