/**
 * Full-Duplex Realtime Voice Session Manager
 *
 * Bridges microphone PCM16 capture -> OpenAI Realtime / Gemini Live WebSocket
 * adapters -> sequential PCM16 audio playback, tool dispatch, barge-in, and
 * unified turn timeline coordination.
 */

import { getApiKey, hasApiKey, performAccessibilityAction, parseElementIndex } from '../ipc';
import {
  createRealtimeClient,
  stripDataUrlPrefix,
  type RealtimeClient,
  type RealtimeEvent,
  type RealtimeProviderId,
  type RealtimeToolDefinition,
} from '../providers/realtime';
import { globalUndoStack } from '../safety/undoStack';
import { globalSkillStore } from '../agent/skillStore';
import { executeAgentTool } from '../agent/toolRegistry';
import { globalBargeInController } from './bargeInController';
import { evaluateTwoTierSafety } from '../safety/twoTierSafety';
import { isHaltActive, subscribeKillSwitch } from '../safety/killSwitch';
import { globalSkydiveSession } from '../safety/skydiveSession';
import { globalPrivacyRetention, globalCostGuard } from '../safety/privacyRetention';
import { globalSkydiveRunner } from '../agent/realtimeLoop';
import { PCM16_WORKLET_NAME, registerPcm16Worklet } from './pcm16Worklet';

export type RealtimeSessionStatus = 'idle' | 'connecting' | 'live' | 'error' | 'closed';

export interface RealtimeSessionState {
  status: RealtimeSessionStatus;
  provider: RealtimeProviderId | null;
  lastTranscript: string;
  error: string | null;
  isMuted: boolean;
}

export interface RealtimeSessionStartOptions {
  preferredProvider?: RealtimeProviderId;
  systemInstruction?: string;
  speedMode?: 'default' | 'fastest';
  onToolCall?: (name: string, args: Record<string, any>) => Promise<any>;
}

export type RealtimeSessionListener = (state: RealtimeSessionState) => void;

export const MISSING_REALTIME_KEY_MESSAGE =
  'Add an OpenAI or Gemini API key in Settings to enable Live Duplex voice.';

export const REALTIME_DESKTOP_TOOLS: RealtimeToolDefinition[] = [
  {
    name: 'open_app',
    description: 'Open or launch a desktop application by name.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Application name to open.' },
      },
      required: ['name'],
    },
  },
  {
    name: 'ax_press',
    description: 'Perform a native accessibility action (such as AXPress) on a UI element index.',
    parameters: {
      type: 'object',
      properties: {
        element_index: { type: 'number', description: 'Accessibility element index.' },
        action: { type: 'string', description: 'Accessibility action name (default: AXPress).' },
      },
      required: ['element_index'],
    },
  },
  {
    name: 'gui_click',
    description: 'Click on the screen at normalized or pixel coordinates or on a labeled target.',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'Horizontal screen coordinate.' },
        y: { type: 'number', description: 'Vertical screen coordinate.' },
        button: { type: 'string', enum: ['left', 'right', 'double'], description: 'Mouse button.' },
        target: { type: 'string', description: 'Optional visual target description.' },
      },
    },
  },
  {
    name: 'undo_last',
    description: 'Undo the most recent reversible desktop action.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'run_skill',
    description: 'Replay a saved local skill by trigger phrase, name, or id.',
    parameters: {
      type: 'object',
      properties: {
        phrase: { type: 'string', description: 'Trigger phrase or skill name to match and replay.' },
        id: { type: 'string', description: 'Optional exact skill ID.' },
      },
    },
  },
  {
    name: 'set_volume',
    description: 'Set the system output volume from 0 to 100.',
    parameters: {
      type: 'object',
      properties: {
        level: { type: 'number', description: 'Volume level between 0 and 100.' },
      },
      required: ['level'],
    },
  },
];

function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  if (typeof btoa === 'function') {
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
  }
  const maybeBuffer = (globalThis as { Buffer?: { from(data: Uint8Array): { toString(enc: string): string } } }).Buffer;
  if (maybeBuffer) {
    return maybeBuffer.from(bytes).toString('base64');
  }
  throw new Error('No base64 encoder available in this runtime.');
}

function base64ToBytes(base64: string): Uint8Array {
  const cleaned = stripDataUrlPrefix(base64).replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array(0);
  if (typeof atob === 'function') {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  const maybeBuffer = (globalThis as { Buffer?: { from(data: string, enc: string): Uint8Array } }).Buffer;
  if (maybeBuffer) {
    const buf = maybeBuffer.from(cleaned, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  throw new Error('No base64 decoder available in this runtime.');
}

/**
 * Converts normalized Float32 PCM samples [-1, 1] to little-endian PCM16 base64.
 */
export function float32ToPcm16Base64(samples: Float32Array): string {
  if (!samples || samples.length === 0) return '';
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const raw = samples[i];
    const clamped = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, int16, true);
  }
  return bytesToBase64(new Uint8Array(buffer));
}

/**
 * Decodes little-endian PCM16 base64 audio into normalized Float32 samples [-1, 1].
 */
export function pcm16Base64ToFloat32(base64: string): Float32Array {
  if (!base64 || !base64.trim()) return new Float32Array(0);
  const bytes = base64ToBytes(base64);
  const sampleCount = Math.floor(bytes.length / 2);
  if (sampleCount === 0) return new Float32Array(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const output = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    output[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return output;
}

function parseSampleRate(mimeType: string, fallback: number = 24000): number {
  const match = /rate=(\d+)/i.exec(mimeType || '');
  if (!match) return fallback;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function resampleLinear(
  input: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (!input.length || fromRate === toRate || fromRate <= 0 || toRate <= 0) {
    return input;
  }
  const ratio = fromRate / toRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i += 1) {
    const srcPos = i * ratio;
    const low = Math.floor(srcPos);
    const high = Math.min(input.length - 1, low + 1);
    const weight = srcPos - low;
    output[i] = input[low] * (1 - weight) + input[high] * weight;
  }
  return output;
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples.length);
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function createAudioContext(sampleRate?: number): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  if (sampleRate) {
    try {
      return new Ctor({ sampleRate });
    } catch {
      // Fallback to browser default sample rate if requested rate is unsupported
    }
  }
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

async function readStoredKey(target: 'openai' | 'gemini'): Promise<string | null> {
  try {
    const exists = await hasApiKey(target);
    if (!exists) return null;
  } catch {
    // Some runtimes may not support hasApiKey; fall through to getApiKey check.
  }
  try {
    const key = await getApiKey(target);
    const trimmed = typeof key === 'string' ? key.trim() : '';
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

async function resolveRealtimeCredentials(
  preferredProvider?: RealtimeProviderId
): Promise<{ provider: RealtimeProviderId; apiKey: string } | null> {
  const order: RealtimeProviderId[] =
    preferredProvider === 'gemini_live'
      ? ['gemini_live', 'openai_realtime']
      : ['openai_realtime', 'gemini_live'];

  for (const provider of order) {
    const keyTarget = provider === 'openai_realtime' ? 'openai' : 'gemini';
    const apiKey = await readStoredKey(keyTarget);
    if (apiKey) {
      return { provider, apiKey };
    }
  }
  return null;
}

export class RealtimeDuplexSession {
  private state: RealtimeSessionState = {
    status: 'idle',
    provider: null,
    lastTranscript: '',
    error: null,
    isMuted: false,
  };

  private listeners: Set<RealtimeSessionListener> = new Set();
  private client: RealtimeClient | null = null;
  private unsubscribeClient: (() => void) | null = null;
  private unsubscribeKillSwitch: (() => void) | null = null;
  private unsubscribeSession: (() => void) | null = null;
  private startOptions: RealtimeSessionStartOptions = {};

  private micStream: MediaStream | null = null;
  private micContext: AudioContext | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micSink: GainNode | null = null;

  private playbackContext: AudioContext | null = null;
  private scheduledSources: Set<AudioBufferSourceNode> = new Set();
  private nextPlaybackTime = 0;

  private activeAssistantTurnId: string | null = null;
  private assistantTurnBuffer = '';
  private isStopping = false;
  private isHandlingInterrupt = false;

  public getState(): RealtimeSessionState {
    return { ...this.state };
  }

  public subscribe(listener: RealtimeSessionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async start(options: RealtimeSessionStartOptions = {}): Promise<boolean> {
    if (this.state.status === 'live' || this.state.status === 'connecting') {
      this.stop();
    }

    this.isStopping = false;
    this.startOptions = options;
    this.assistantTurnBuffer = '';
    this.activeAssistantTurnId = null;

    this.setState({
      status: 'connecting',
      provider: null,
      lastTranscript: '',
      error: null,
      isMuted: false,
    });

    const credentials = await resolveRealtimeCredentials(options.preferredProvider);
    if (!credentials) {
      this.setState({
        status: 'error',
        provider: null,
        error: MISSING_REALTIME_KEY_MESSAGE,
      });
      return false;
    }

    const { provider, apiKey } = credentials;
    const inputSampleRate = provider === 'gemini_live' ? 16000 : 24000;

    let client: RealtimeClient;
    try {
      client = createRealtimeClient(provider, {
        apiKey,
        systemInstruction: options.systemInstruction,
        speedMode: options.speedMode ?? 'fastest',
        sampleRate: inputSampleRate,
        tools: REALTIME_DESKTOP_TOOLS,
      });
    } catch (err) {
      this.setState({
        status: 'error',
        provider,
        error: err instanceof Error ? err.message : 'Failed to initialize realtime client.',
      });
      return false;
    }

    this.client = client;
    this.unsubscribeClient = client.subscribe((event) => {
      this.handleRealtimeEvent(event);
    });

    this.setState({ provider });

    try {
      await client.connect();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to connect to Live Duplex voice.';
      this.cleanupResources();
      this.setState({
        status: 'error',
        provider,
        error: message,
      });
      return false;
    }

    // In case stop() was called while connect() was awaiting.
    if (this.isStopping || this.client !== client) {
      this.cleanupResources();
      return false;
    }

    this.setState({
      status: 'live',
      provider,
      error: null,
    });
    this.attachSafetySubscriptions();

    await this.startMicrophoneStream(inputSampleRate);
    return true;
  }

  private attachSafetySubscriptions(): void {
    this.detachSafetySubscriptions();
    this.unsubscribeKillSwitch = subscribeKillSwitch((event) => {
      if (event.halted) {
        globalSkydiveRunner.cancel();
        this.stop();
      }
    });
    this.unsubscribeSession = globalSkydiveSession.subscribe((sessionState) => {
      if (sessionState.mode === 'halted') {
        globalSkydiveRunner.cancel();
        this.stop();
      } else if (sessionState.mode === 'paused') {
        this.interrupt();
      }
    });
    globalBargeInController.registerHooks({
      onInterruptRealtime: () => {
        if (this.state.status === 'live' || this.state.status === 'connecting') {
          this.interrupt();
        }
      },
      onSteerActiveTask: () => {
        globalSkydiveRunner.cancel();
      },
    });
  }

  private detachSafetySubscriptions(): void {
    if (this.unsubscribeKillSwitch) {
      this.unsubscribeKillSwitch();
      this.unsubscribeKillSwitch = null;
    }
    if (this.unsubscribeSession) {
      this.unsubscribeSession();
      this.unsubscribeSession = null;
    }
  }

  public stop(): void {
    this.isStopping = true;
    this.detachSafetySubscriptions();
    this.cleanupResources();
    this.activeAssistantTurnId = null;
    this.assistantTurnBuffer = '';
    this.startOptions = {};
    globalBargeInController.setAssistantSpeaking(false);
    this.setState({
      status: 'idle',
      provider: null,
      lastTranscript: '',
      error: null,
      isMuted: false,
    });
    this.isStopping = false;
  }

  public interrupt(): void {
    if (this.isHandlingInterrupt) return;
    this.isHandlingInterrupt = true;
    try {
      this.flushPlaybackQueue();
      this.markActiveTurnInterrupted();
      globalBargeInController.setAssistantSpeaking(false);
      if (this.client && this.client.isConnected()) {
        this.client.interrupt();
      }
    } finally {
      this.isHandlingInterrupt = false;
    }
  }

  public sendText(text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed || !this.client || !this.client.isConnected()) {
      return false;
    }
    globalBargeInController.onUserTextSubmitted(trimmed);
    this.client.sendText(trimmed);
    this.setState({ lastTranscript: trimmed });
    return true;
  }

  public setMuted(muted: boolean): void {
    this.setState({ isMuted: Boolean(muted) });
  }

  private async startMicrophoneStream(targetSampleRate: number): Promise<void> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      if (this.isStopping || !this.client || !this.client.isConnected()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const audioCtx = createAudioContext(targetSampleRate);
      if (!audioCtx) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        await audioCtx.resume().catch(() => {});
      }

      const source = audioCtx.createMediaStreamSource(stream);
      const zeroGain = audioCtx.createGain();
      zeroGain.gain.value = 0;

      // Prefer modern AudioWorklet (16kHz PCM16 mono) for Gemini Live / OpenAI Realtime.
      const workletReady = await registerPcm16Worklet(audioCtx).catch(() => false);
      if (workletReady && !this.isStopping && this.client && this.client.isConnected()) {
        const workletNode = new AudioWorkletNode(audioCtx, PCM16_WORKLET_NAME);
        workletNode.port.onmessage = (event: MessageEvent) => {
          if (this.isStopping || this.state.isMuted || !this.client || !this.client.isConnected()) {
            return;
          }
          const buffer = event.data as ArrayBuffer;
          if (!buffer || buffer.byteLength === 0) return;
          const pcmBytes = new Uint8Array(buffer);
          this.client.sendAudioChunk(bytesToBase64(pcmBytes));
        };
        source.connect(workletNode);
        workletNode.connect(zeroGain);
        zeroGain.connect(audioCtx.destination);
        this.micStream = stream;
        this.micContext = audioCtx;
        this.micSource = source;
        this.micProcessor = workletNode as unknown as ScriptProcessorNode;
        this.micSink = zeroGain;
        return;
      }

      const processor = audioCtx.createScriptProcessor(4096, 1, 1);

      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (this.isStopping || this.state.isMuted || !this.client || !this.client.isConnected()) {
          return;
        }
        const channelData = event.inputBuffer.getChannelData(0);
        if (!channelData || channelData.length === 0) return;

        // Report mic energy to the unified barge-in coordinator during active speech.
        if (globalBargeInController.isAssistantSpeaking()) {
          const rms = computeRms(channelData);
          if (globalBargeInController.onUserSpeechDetected(rms)) {
            this.interrupt();
          }
        }

        const samples =
          audioCtx.sampleRate !== targetSampleRate
            ? resampleLinear(channelData, audioCtx.sampleRate, targetSampleRate)
            : channelData;

        const base64 = float32ToPcm16Base64(samples);
        if (base64) {
          this.client.sendAudioChunk(base64, targetSampleRate);
        }
      };

      source.connect(processor);
      processor.connect(zeroGain);
      zeroGain.connect(audioCtx.destination);

      this.micStream = stream;
      this.micContext = audioCtx;
      this.micSource = source;
      this.micProcessor = processor;
      this.micSink = zeroGain;
    } catch (err) {
      if (!this.isStopping) {
        const message =
          err instanceof Error
            ? `Microphone access unavailable: ${err.message}`
            : 'Microphone access unavailable.';
        this.setState({ error: message });
      }
    }
  }

  private enqueuePlaybackChunk(base64: string, mimeType: string): void {
    const sampleRate = parseSampleRate(mimeType, 24000);
    const samples = pcm16Base64ToFloat32(base64);
    if (samples.length === 0) return;

    if (!this.playbackContext || this.playbackContext.state === 'closed') {
      this.playbackContext = createAudioContext(sampleRate);
      this.nextPlaybackTime = 0;
    }

    const ctx = this.playbackContext;
    if (!ctx) return;

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      ctx.resume().catch(() => {});
    }

    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startTime = Math.max(ctx.currentTime, this.nextPlaybackTime);
    this.nextPlaybackTime = startTime + buffer.duration;

    this.scheduledSources.add(source);
    globalBargeInController.setAssistantSpeaking(true);

    source.onended = () => {
      this.scheduledSources.delete(source);
      if (this.scheduledSources.size === 0) {
        globalBargeInController.setAssistantSpeaking(false);
      }
    };

    try {
      source.start(startTime);
    } catch {
      this.scheduledSources.delete(source);
      if (this.scheduledSources.size === 0) {
        globalBargeInController.setAssistantSpeaking(false);
      }
    }
  }

  private flushPlaybackQueue(): void {
    this.scheduledSources.forEach((source) => {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Node may already be stopped or ended
      }
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    });
    this.scheduledSources.clear();
    this.nextPlaybackTime = 0;
  }

  private markActiveTurnInterrupted(): void {
    if (this.activeAssistantTurnId) {
      globalBargeInController.updateTurn(this.activeAssistantTurnId, {
        interrupted: true,
        streaming: false,
      });
      this.activeAssistantTurnId = null;
      this.assistantTurnBuffer = '';
    }
  }

  private handleRealtimeEvent(event: RealtimeEvent): void {
    switch (event.type) {
      case 'connected': {
        this.setState({
          status: 'live',
          provider: event.provider,
          error: null,
        });
        break;
      }

      case 'disconnected': {
        if (this.isStopping) return;
        this.cleanupMediaAndPlayback();
        this.client = null;
        if (this.unsubscribeClient) {
          this.unsubscribeClient();
          this.unsubscribeClient = null;
        }
        globalBargeInController.setAssistantSpeaking(false);
        this.markActiveTurnInterrupted();
        this.setState({
          status: this.state.status === 'error' ? 'error' : 'closed',
        });
        break;
      }

      case 'audio_delta': {
        this.enqueuePlaybackChunk(event.audioBase64, event.mimeType);
        break;
      }

      case 'transcript_delta': {
        if (event.role === 'assistant') {
          this.assistantTurnBuffer += event.text;
          if (!this.activeAssistantTurnId) {
            const turn = globalBargeInController.appendTurn({
              source: 'voice',
              role: 'assistant',
              text: this.assistantTurnBuffer,
              streaming: true,
            });
            this.activeAssistantTurnId = turn.id;
          } else {
            globalBargeInController.updateTurn(this.activeAssistantTurnId, {
              text: this.assistantTurnBuffer,
              streaming: true,
            });
          }
          this.setState({ lastTranscript: this.assistantTurnBuffer });
        } else {
          this.setState({ lastTranscript: event.text });
        }
        break;
      }

      case 'transcript_done': {
        if (event.role === 'assistant') {
          if (this.activeAssistantTurnId) {
            globalBargeInController.updateTurn(this.activeAssistantTurnId, {
              text: event.text,
              streaming: false,
            });
            this.activeAssistantTurnId = null;
          } else {
            globalBargeInController.appendTurn({
              source: 'voice',
              role: 'assistant',
              text: event.text,
              streaming: false,
            });
          }
          this.assistantTurnBuffer = '';
        } else {
          globalBargeInController.appendTurn({
            source: 'voice',
            role: 'user',
            text: event.text,
          });
        }
        this.setState({ lastTranscript: event.text });
        break;
      }

      case 'interrupted': {
        if (this.isHandlingInterrupt) return;
        this.isHandlingInterrupt = true;
        try {
          this.flushPlaybackQueue();
          this.markActiveTurnInterrupted();
          globalBargeInController.setAssistantSpeaking(false);
          if (
            event.reason !== 'client_interrupt' &&
            this.client &&
            this.client.isConnected()
          ) {
            this.client.interrupt();
          }
        } finally {
          this.isHandlingInterrupt = false;
        }
        break;
      }

      case 'tool_call': {
        void this.dispatchToolCall(event.callId, event.name, event.arguments);
        break;
      }

      case 'error': {
        this.setState({
          error: event.message,
          ...(event.fatal ? { status: 'error' as const } : {}),
        });
        break;
      }

      case 'usage': {
        const u = event.usage;
        if (u) {
          const inputTokens = typeof u.inputTokens === 'number' && u.inputTokens >= 0 ? u.inputTokens : 0;
          const outputTokens = typeof u.outputTokens === 'number' && u.outputTokens >= 0 ? u.outputTokens : 0;
          const fallbackTotal = typeof u.totalTokens === 'number' && u.totalTokens >= 0 ? u.totalTokens : 0;
          const estUsd =
            inputTokens > 0 || outputTokens > 0
              ? (inputTokens * 5 + outputTokens * 20) / 1_000_000
              : (fallbackTotal * 12.5) / 1_000_000;
          if (estUsd > 0) {
            const status = globalCostGuard.recordSpend(estUsd);
            if (status.state === 'exceeded' || status.state === 'local_only_blocked') {
              globalPrivacyRetention.recordSafetyFlag({
                severity: 'blocked',
                category: 'allowance',
                actionSummary: 'Live Duplex stopped by CostGuard spend cap',
                reason: status.message || `Session spend exceeded $${status.maxSessionUsd.toFixed(2)}.`,
              });
              this.setState({
                error: status.message || `Cloud spend cap reached ($${status.maxSessionUsd.toFixed(2)}).`,
              });
              this.stop();
            }
          }
        }
        break;
      }
    }
  }

  private async dispatchToolCall(
    callId: string,
    name: string,
    args: Record<string, any>
  ): Promise<void> {
    const activeClient = this.client;
    if (!activeClient || !activeClient.isConnected()) return;

    let result: unknown;
    try {
      if (this.startOptions.onToolCall) {
        result = await this.startOptions.onToolCall(name, args);
      } else {
        result = await this.executeDefaultTool(name, args);
      }
    } catch (err) {
      result = {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    if (this.client === activeClient && activeClient.isConnected()) {
      activeClient.sendToolResult(callId, result, name);
    }
  }

  private async executeDefaultTool(
    name: string,
    args: Record<string, any>
  ): Promise<unknown> {
    if (isHaltActive()) {
      return { ok: false, blocked: true, error: 'Action refused: Emergency Kill Switch is tripped.' };
    }
    const sessionState = globalSkydiveSession.getState();
    if (sessionState.mode === 'paused' || sessionState.mode === 'halted') {
      return {
        ok: false,
        blocked: true,
        error: `Action refused: Skydive session is ${sessionState.mode}.`,
      };
    }

    const evaluation = await evaluateTwoTierSafety({
      tool: name,
      args,
      userGoal: this.state.lastTranscript || `Live Duplex tool call: ${name}`,
      policyMode: sessionState.policyMode,
    });
    if (evaluation.finalVerdict === 'block') {
      globalPrivacyRetention.recordSafetyFlag({
        severity: 'blocked',
        category: 'destructive',
        actionSummary: `Live Duplex blocked tool "${name}"`,
        reason: evaluation.tier1.reasons.join('; ') || 'Blocked by Tier-1 safety gate.',
      });
      return {
        ok: false,
        blocked: true,
        error: evaluation.tier1.reasons.join('; ') || 'Action blocked by safety gate.',
      };
    }
    if (evaluation.finalVerdict === 'pause_for_user') {
      globalPrivacyRetention.recordSafetyFlag({
        severity: 'warning',
        category: evaluation.tier1.mandatoryPauseCategory === 'deletion' ? 'destructive' : 'policy',
        actionSummary: `Live Duplex paused tool "${name}"`,
        reason: evaluation.tier1.reasons.join('; ') || 'Requires explicit user confirmation.',
      });
      return {
        ok: false,
        blocked: true,
        pausedForApproval: true,
        error: evaluation.tier1.reasons.join('; ') || 'Action requires explicit user confirmation before execution.',
      };
    }

    switch (name) {
      case 'undo_last': {
        return await globalUndoStack.undoLast();
      }

      case 'run_skill': {
        const requestedId = typeof args.id === 'string' ? args.id.trim() : '';
        const phrase = String(args.phrase ?? args.name ?? args.skill ?? '').trim();
        const skill = requestedId
          ? globalSkillStore.getSkill(requestedId)
          : globalSkillStore.matchTrigger(phrase);
        if (!skill) {
          return {
            ok: false,
            message: phrase
              ? `No matching skill found for "${phrase}".`
              : 'No matching skill found.',
          };
        }
        return await globalSkillStore.replaySkill(skill.id, async (step) => {
          return await executeAgentTool(step.tool, step.args);
        });
      }

      case 'ax_press': {
        let elementIndex: number;
        try {
          elementIndex = parseElementIndex(args);
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid element_index.',
          };
        }
        const action = typeof args.action === 'string' ? args.action : 'AXPress';
        return await performAccessibilityAction(elementIndex, action);
      }

      case 'set_volume': {
        return await executeAgentTool('set_system_volume', args);
      }

      default: {
        return await executeAgentTool(name, args);
      }
    }
  }

  private cleanupMediaAndPlayback(): void {
    this.flushPlaybackQueue();

    if (this.micProcessor) {
      this.micProcessor.onaudioprocess = null;
      try {
        this.micProcessor.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.micProcessor = null;
    }

    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.micSource = null;
    }

    if (this.micSink) {
      try {
        this.micSink.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.micSink = null;
    }

    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore stop errors
        }
      });
      this.micStream = null;
    }

    if (this.micContext) {
      try {
        if (this.micContext.state !== 'closed') {
          void this.micContext.close().catch(() => {});
        }
      } catch {
        // Ignore close errors
      }
      this.micContext = null;
    }

    if (this.playbackContext) {
      try {
        if (this.playbackContext.state !== 'closed') {
          void this.playbackContext.close().catch(() => {});
        }
      } catch {
        // Ignore close errors
      }
      this.playbackContext = null;
    }
  }

  private cleanupResources(): void {
    this.cleanupMediaAndPlayback();

    if (this.unsubscribeClient) {
      this.unsubscribeClient();
      this.unsubscribeClient = null;
    }

    if (this.client) {
      const wsClient = this.client;
      this.client = null;
      wsClient.close();
    }
  }

  private setState(patch: Partial<RealtimeSessionState>): void {
    this.state = {
      ...this.state,
      ...patch,
    };
    const snapshot = this.getState();
    this.listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch {
        // Isolate subscriber errors
      }
    });
  }
}

export const globalRealtimeDuplexSession = new RealtimeDuplexSession();
