/**
 * OpenAI Realtime API Full-Duplex WebSocket Adapter
 * Connects to wss://api.openai.com/v1/realtime?model=...
 */

import {
  RealtimeClient,
  RealtimeEvent,
  RealtimeEventListener,
  RealtimeSessionConfig,
  RealtimeSocketLike,
  RealtimeTransport,
  SOCKET_OPEN,
  createBrowserWebSocketTransport,
  stripDataUrlPrefix,
} from './types';

export const DEFAULT_OPENAI_REALTIME_MODEL = 'gpt-realtime-2.1';
const OPENAI_REALTIME_ENDPOINT = 'wss://api.openai.com/v1/realtime';
/** OpenAI Realtime API max single continuous session duration (15 min), refreshed 30s early. */
export const OPENAI_MAX_SESSION_MS = 15 * 60 * 1000;
const SESSION_REFRESH_MARGIN_MS = 30 * 1000;

function safeParseJsonObject(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return {};
  }
}

export class OpenAIRealtimeClient implements RealtimeClient {
  public readonly provider = 'openai_realtime' as const;
  public readonly model: string;

  private readonly config: RealtimeSessionConfig;
  private readonly transport: RealtimeTransport;
  private socket: RealtimeSocketLike | null = null;
  private listeners: Set<RealtimeEventListener> = new Set();
  private connected = false;
  private sessionId: string | undefined;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private manualClose = false;

  constructor(config: RealtimeSessionConfig = {}) {
    this.config = config;
    this.model = config.model?.trim() || DEFAULT_OPENAI_REALTIME_MODEL;
    this.transport = config.transport ?? createBrowserWebSocketTransport();
  }

  public isConnected(): boolean {
    return this.connected && this.socket !== null && this.socket.readyState === SOCKET_OPEN;
  }

  public subscribe(listener: RealtimeEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async connect(): Promise<void> {
    if (this.isConnected()) return;

    const apiKey = this.config.apiKey?.trim();
    if (!apiKey) {
      const message =
        'OpenAI Realtime API key is missing. Add your OpenAI API key in Settings to connect.';
      this.emit({
        type: 'error',
        message,
        code: 'MISSING_API_KEY',
        fatal: true,
      });
      throw new Error(message);
    }

    const url = `${OPENAI_REALTIME_ENDPOINT}?model=${encodeURIComponent(this.model)}`;
    const protocols = [
      'realtime',
      `openai-insecure-api-key.${apiKey}`,
    ];
    this.manualClose = false;

    return new Promise<void>((resolve, reject) => {
      let settled = false;

      let ws: RealtimeSocketLike;
      try {
        ws = this.transport.createSocket(url, protocols);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to initialize OpenAI Realtime socket.';
        this.emit({ type: 'error', message, code: 'SOCKET_INIT_FAILED', fatal: true });
        reject(new Error(message));
        return;
      }

      this.socket = ws;

      ws.onopen = () => {
        this.connected = true;
        this.scheduleSessionRefresh();
        this.sendSessionUpdate();
        this.emit({
          type: 'connected',
          provider: this.provider,
          model: this.model,
          sessionId: this.sessionId,
        });
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      ws.onmessage = (event) => {
        this.handleServerMessage(event.data);
      };

      ws.onerror = () => {
        const message = 'OpenAI Realtime WebSocket connection error.';
        this.emit({ type: 'error', message, code: 'SOCKET_ERROR', fatal: !this.connected });
        if (!settled) {
          settled = true;
          reject(new Error(message));
        }
      };

      ws.onclose = (event) => {
        this.connected = false;
        this.socket = null;
        this.emit({
          type: 'disconnected',
          provider: this.provider,
          code: event?.code,
          reason: event?.reason,
        });
        if (!settled) {
          settled = true;
          reject(new Error('OpenAI Realtime WebSocket closed before connecting.'));
        }
      };
    });
  }

  public sendAudioChunk(pcm16Base64: string): void {
    if (!pcm16Base64) return;
    this.sendPayload({
      type: 'input_audio_buffer.append',
      audio: pcm16Base64,
    });
  }

  public sendImageFrame(jpegBase64: string, mimeType: string = 'image/jpeg'): void {
    const clean = stripDataUrlPrefix(jpegBase64);
    if (!clean) return;

    this.sendPayload({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [
          {
            type: 'input_image',
            image_url: `data:${mimeType};base64,${clean}`,
          },
        ],
      },
    });
  }

  public sendText(text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;

    this.sendPayload({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: trimmed,
          },
        ],
      },
    });

    this.sendPayload({ type: 'response.create' });
  }

  public sendToolResult(callId: string, output: unknown): void {
    if (!callId) return;
    const serialized = typeof output === 'string' ? output : JSON.stringify(output ?? null);

    this.sendPayload({
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: callId,
        output: serialized,
      },
    });

    this.sendPayload({ type: 'response.create' });
  }

  public interrupt(): void {
    this.sendPayload({ type: 'response.cancel' });
    this.sendPayload({ type: 'input_audio_buffer.clear' });
    this.emit({ type: 'interrupted', reason: 'client_interrupt' });
  }

  public close(): void {
    this.manualClose = true;
    this.clearExpiryTimer();
    const ws = this.socket;
    this.connected = false;
    this.socket = null;
    if (ws) {
      try {
        ws.close(1000, 'Client closed session');
      } catch {
        // Ignore close errors
      }
    }
  }

  public async reconnect(): Promise<void> {
    this.clearExpiryTimer();
    const prev = this.socket;
    this.connected = false;
    this.socket = null;
    if (prev) {
      try {
        prev.close(1000, 'Proactive session refresh');
      } catch {
        // Ignore close errors
      }
    }
    if (!this.manualClose) {
      await this.connect();
    }
  }

  private scheduleSessionRefresh(): void {
    this.clearExpiryTimer();
    this.expiryTimer = setTimeout(() => {
      if (!this.manualClose) {
        void this.reconnect().catch(() => {});
      }
    }, Math.max(1000, OPENAI_MAX_SESSION_MS - SESSION_REFRESH_MARGIN_MS));
  }

  private clearExpiryTimer(): void {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  private sendSessionUpdate(): void {
    const modalities = this.config.modalities?.length
      ? this.config.modalities
      : ['text', 'audio'];
    const silenceDurationMs =
      this.config.silenceDurationMs ?? (this.config.speedMode === 'fastest' ? 250 : 500);

    const session: Record<string, unknown> = {
      modalities,
      input_audio_format: 'pcm16',
      output_audio_format: 'pcm16',
      input_audio_transcription: {
        model: 'whisper-1',
      },
      turn_detection: {
        type: 'server_vad',
        threshold: this.config.vadThreshold ?? 0.5,
        prefix_padding_ms: 300,
        silence_duration_ms: silenceDurationMs,
      },
    };

    if (this.config.systemInstruction) {
      session.instructions = this.config.systemInstruction;
    }

    if (this.config.voice) {
      session.voice = this.config.voice;
    }

    if (this.config.tools && this.config.tools.length > 0) {
      session.tools = this.config.tools.map((tool) => ({
        type: 'function',
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters ?? { type: 'object', properties: {} },
      }));
      session.tool_choice = 'auto';
    }

    this.sendPayload({
      type: 'session.update',
      session,
    });
  }

  private sendPayload(payload: Record<string, unknown>): void {
    if (!this.socket || this.socket.readyState !== SOCKET_OPEN) {
      this.emit({
        type: 'error',
        message: 'Cannot send payload: OpenAI Realtime socket is not connected.',
        code: 'NOT_CONNECTED',
      });
      return;
    }

    try {
      this.socket.send(JSON.stringify(payload));
    } catch (err) {
      this.emit({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to send Realtime message.',
        code: 'SEND_FAILED',
      });
    }
  }

  private handleServerMessage(rawData: unknown): void {
    if (typeof rawData !== 'string') return;

    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      this.emit({
        type: 'error',
        message: 'Received malformed JSON from OpenAI Realtime.',
        code: 'INVALID_JSON',
      });
      return;
    }

    const type = typeof msg.type === 'string' ? msg.type : '';

    switch (type) {
      case 'session.created':
      case 'session.updated': {
        const session = msg.session as Record<string, unknown> | undefined;
        if (session && typeof session.id === 'string') {
          this.sessionId = session.id;
        }
        break;
      }

      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta':
      case 'response.text.delta': {
        if (typeof msg.delta === 'string' && msg.delta.length > 0) {
          this.emit({
            type: 'transcript_delta',
            role: 'assistant',
            text: msg.delta,
            itemId: typeof msg.item_id === 'string' ? msg.item_id : undefined,
          });
        }
        break;
      }

      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done':
      case 'response.text.done': {
        const text =
          typeof msg.transcript === 'string'
            ? msg.transcript
            : typeof msg.text === 'string'
            ? msg.text
            : '';
        if (text) {
          this.emit({
            type: 'transcript_done',
            role: 'assistant',
            text,
            itemId: typeof msg.item_id === 'string' ? msg.item_id : undefined,
          });
        }
        break;
      }

      case 'conversation.item.input_audio_transcription.completed': {
        if (typeof msg.transcript === 'string' && msg.transcript.trim()) {
          this.emit({
            type: 'transcript_done',
            role: 'user',
            text: msg.transcript.trim(),
            itemId: typeof msg.item_id === 'string' ? msg.item_id : undefined,
          });
        }
        break;
      }

      case 'response.output_audio.delta':
      case 'response.audio.delta': {
        if (typeof msg.delta === 'string' && msg.delta.length > 0) {
          this.emit({
            type: 'audio_delta',
            audioBase64: msg.delta,
            mimeType: 'audio/pcm;rate=24000',
            itemId: typeof msg.item_id === 'string' ? msg.item_id : undefined,
          });
        }
        break;
      }

      case 'input_audio_buffer.speech_started': {
        this.emit({
          type: 'interrupted',
          reason: 'server_vad_speech_started',
        });
        break;
      }

      case 'response.function_call_arguments.done': {
        const callId = typeof msg.call_id === 'string' ? msg.call_id : '';
        const name = typeof msg.name === 'string' ? msg.name : '';
        const rawArguments = typeof msg.arguments === 'string' ? msg.arguments : '{}';
        if (callId && name) {
          this.emit({
            type: 'tool_call',
            callId,
            name,
            arguments: safeParseJsonObject(rawArguments),
            rawArguments,
          });
        }
        break;
      }

      case 'response.done': {
        const response = msg.response as Record<string, unknown> | undefined;
        const usage = response?.usage as Record<string, unknown> | undefined;
        if (usage) {
          this.emit({
            type: 'usage',
            usage: {
              inputTokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : undefined,
              outputTokens: typeof usage.output_tokens === 'number' ? usage.output_tokens : undefined,
              totalTokens: typeof usage.total_tokens === 'number' ? usage.total_tokens : undefined,
              raw: usage,
            },
          });
        }
        break;
      }

      case 'error': {
        const err = msg.error as Record<string, unknown> | undefined;
        const message =
          typeof err?.message === 'string'
            ? err.message
            : typeof msg.message === 'string'
            ? msg.message
            : 'OpenAI Realtime server error.';
        this.emit({
          type: 'error',
          message,
          code: typeof err?.code === 'string' ? err.code : undefined,
        });
        break;
      }

      default:
        break;
    }
  }

  private emit(event: RealtimeEvent): void {
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors
      }
    });
  }
}
