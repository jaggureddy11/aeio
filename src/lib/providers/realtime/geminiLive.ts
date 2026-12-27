/**
 * Gemini Live API Full-Duplex WebSocket Adapter
 * Connects to wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent
 *
 * Security: never logs the WebSocket URL or its API key query parameter.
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

export const DEFAULT_GEMINI_LIVE_MODEL = 'models/gemini-live-1';
const GEMINI_LIVE_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
/** Gemini Live API max default session duration (10 min), refreshed 30s early. */
export const GEMINI_MAX_SESSION_MS = 10 * 60 * 1000;
const SESSION_REFRESH_MARGIN_MS = 30 * 1000;

function normalizeGeminiModel(model?: string): string {
  const trimmed = model?.trim();
  if (!trimmed) return DEFAULT_GEMINI_LIVE_MODEL;
  return trimmed.startsWith('models/') ? trimmed : `models/${trimmed}`;
}

export class GeminiLiveClient implements RealtimeClient {
  public readonly provider = 'gemini_live' as const;
  public readonly model: string;

  private readonly config: RealtimeSessionConfig;
  private readonly transport: RealtimeTransport;
  private socket: RealtimeSocketLike | null = null;
  private listeners: Set<RealtimeEventListener> = new Set();
  private connected = false;
  private assistantTurnBuffer = '';
  private pendingCallNames: Map<string, string> = new Map();
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private manualClose = false;

  constructor(config: RealtimeSessionConfig = {}) {
    this.config = config;
    this.model = normalizeGeminiModel(config.model);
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
        'Gemini Live API key is missing. Add your Gemini API key in Settings to connect.';
      this.emit({
        type: 'error',
        message,
        code: 'MISSING_API_KEY',
        fatal: true,
      });
      throw new Error(message);
    }

    // Never log or expose this URL in errors/events because it contains the key query param.
    const url = `${GEMINI_LIVE_ENDPOINT}?key=${encodeURIComponent(apiKey)}`;

    return new Promise<void>((resolve, reject) => {
      let settled = false;

      let ws: RealtimeSocketLike;
      try {
        ws = this.transport.createSocket(url);
      } catch {
        const message = 'Failed to initialize Gemini Live WebSocket connection.';
        this.emit({ type: 'error', message, code: 'SOCKET_INIT_FAILED', fatal: true });
        reject(new Error(message));
        return;
      }

      this.socket = ws;

      ws.onopen = () => {
        this.connected = true;
        this.manualClose = false;
        this.scheduleSessionRefresh();
        this.sendSetup();
        this.emit({
          type: 'connected',
          provider: this.provider,
          model: this.model,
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
        const message = 'Gemini Live WebSocket connection error.';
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
          reject(new Error('Gemini Live WebSocket closed before connecting.'));
        }
      };
    });
  }

  public sendAudioChunk(pcm16Base64: string, sampleRate: number = 16000): void {
    if (!pcm16Base64) return;
    this.sendPayload({
      realtimeInput: {
        audio: {
          mimeType: `audio/pcm;rate=${sampleRate}`,
          data: pcm16Base64,
        },
      },
    });
  }

  public sendImageFrame(base64: string, mimeType: string = 'image/jpeg'): void {
    const clean = stripDataUrlPrefix(base64);
    if (!clean) return;

    this.sendPayload({
      realtimeInput: {
        video: {
          mimeType,
          data: clean,
        },
      },
    });
  }

  public sendText(text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;

    this.sendPayload({
      clientContent: {
        turns: [
          {
            role: 'user',
            parts: [{ text: trimmed }],
          },
        ],
        turnComplete: true,
      },
    });
  }

  /**
   * Sends a tool function response.
   * Supports both explicit Gemini form `sendToolResult(callId, name, response)`
   * and polymorphic RealtimeClient form `sendToolResult(callId, response)`.
   */
  public sendToolResult(callId: string, nameOrResponse: unknown, response?: unknown): void {
    if (!callId) return;

    let fnName: string;
    let payload: unknown;

    if (response !== undefined) {
      fnName = String(nameOrResponse || this.pendingCallNames.get(callId) || 'function');
      payload = response;
    } else {
      fnName = this.pendingCallNames.get(callId) || 'function';
      payload = nameOrResponse;
    }

    this.pendingCallNames.delete(callId);

    const normalizedResponse =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : { result: payload };

    this.sendPayload({
      toolResponse: {
        functionResponses: [
          {
            id: callId,
            name: fnName,
            response: normalizedResponse,
          },
        ],
      },
    });
  }

  public interrupt(): void {
    this.assistantTurnBuffer = '';
    this.sendPayload({
      clientContent: {
        turns: [],
        turnComplete: true,
      },
    });
    this.emit({ type: 'interrupted', reason: 'client_interrupt' });
  }

  public async reconnect(): Promise<void> {
    this.clearExpiryTimer();
    const ws = this.socket;
    this.connected = false;
    this.socket = null;
    if (ws) {
      try {
        ws.close(1000, 'Proactive session refresh');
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
    }, Math.max(1000, GEMINI_MAX_SESSION_MS - SESSION_REFRESH_MARGIN_MS));
  }

  private clearExpiryTimer(): void {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  public close(): void {
    this.manualClose = true;
    this.clearExpiryTimer();
    const ws = this.socket;
    this.connected = false;
    this.socket = null;
    this.assistantTurnBuffer = '';
    this.pendingCallNames.clear();
    if (ws) {
      try {
        ws.close(1000, 'Client closed session');
      } catch {
        // Ignore close errors
      }
    }
  }

  private sendSetup(): void {
    const responseModalities = this.config.modalities?.length
      ? this.config.modalities.map((m) => m.toUpperCase())
      : ['AUDIO'];

    const generationConfig: Record<string, unknown> = {
      responseModalities,
    };

    if (this.config.voice) {
      generationConfig.speechConfig = {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: this.config.voice,
          },
        },
      };
    }

    const setup: Record<string, unknown> = {
      model: this.model,
      generationConfig,
    };

    if (this.config.systemInstruction) {
      setup.systemInstruction = {
        parts: [{ text: this.config.systemInstruction }],
      };
    }

    if (this.config.tools && this.config.tools.length > 0) {
      setup.tools = [
        {
          functionDeclarations: this.config.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters ?? { type: 'object', properties: {} },
          })),
        },
      ];
    }

    this.sendPayload({ setup });
  }

  private sendPayload(payload: Record<string, unknown>): void {
    if (!this.socket || this.socket.readyState !== SOCKET_OPEN) {
      this.emit({
        type: 'error',
        message: 'Cannot send payload: Gemini Live socket is not connected.',
        code: 'NOT_CONNECTED',
      });
      return;
    }

    try {
      this.socket.send(JSON.stringify(payload));
    } catch {
      this.emit({
        type: 'error',
        message: 'Failed to send Gemini Live message.',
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
        message: 'Received malformed JSON from Gemini Live.',
        code: 'INVALID_JSON',
      });
      return;
    }

    if (msg.error && typeof msg.error === 'object') {
      const err = msg.error as Record<string, unknown>;
      this.emit({
        type: 'error',
        message:
          typeof err.message === 'string'
            ? err.message
            : 'Gemini Live server error.',
        code: typeof err.code === 'string' || typeof err.code === 'number'
          ? String(err.code)
          : undefined,
      });
      return;
    }

    const serverContent = msg.serverContent as Record<string, unknown> | undefined;
    if (serverContent) {
      if (serverContent.interrupted === true) {
        this.assistantTurnBuffer = '';
        this.emit({ type: 'interrupted', reason: 'server_interrupted' });
      }

      const modelTurn = serverContent.modelTurn as Record<string, unknown> | undefined;
      const parts = Array.isArray(modelTurn?.parts)
        ? (modelTurn?.parts as Record<string, unknown>[])
        : [];

      for (const part of parts) {
        if (typeof part.text === 'string' && part.text.length > 0) {
          this.assistantTurnBuffer += part.text;
          this.emit({
            type: 'transcript_delta',
            role: 'assistant',
            text: part.text,
          });
        }

        const inlineData = part.inlineData as Record<string, unknown> | undefined;
        if (inlineData && typeof inlineData.data === 'string' && inlineData.data.length > 0) {
          this.emit({
            type: 'audio_delta',
            audioBase64: inlineData.data,
            mimeType:
              typeof inlineData.mimeType === 'string'
                ? inlineData.mimeType
                : 'audio/pcm;rate=24000',
          });
        }
      }

      if (serverContent.turnComplete === true) {
        if (this.assistantTurnBuffer.trim()) {
          this.emit({
            type: 'transcript_done',
            role: 'assistant',
            text: this.assistantTurnBuffer,
          });
        }
        this.assistantTurnBuffer = '';
      }
    }

    const toolCall = msg.toolCall as Record<string, unknown> | undefined;
    const functionCalls = Array.isArray(toolCall?.functionCalls)
      ? (toolCall?.functionCalls as Record<string, unknown>[])
      : [];

    for (const call of functionCalls) {
      const callId = typeof call.id === 'string' ? call.id : `call-${Date.now()}`;
      const name = typeof call.name === 'string' ? call.name : '';
      const args =
        call.args && typeof call.args === 'object' && !Array.isArray(call.args)
          ? (call.args as Record<string, unknown>)
          : {};
      if (name) {
        this.pendingCallNames.set(callId, name);
        this.emit({
          type: 'tool_call',
          callId,
          name,
          arguments: args,
        });
      }
    }

    const usageMetadata = msg.usageMetadata as Record<string, unknown> | undefined;
    if (usageMetadata) {
      this.emit({
        type: 'usage',
        usage: {
          inputTokens:
            typeof usageMetadata.promptTokenCount === 'number'
              ? usageMetadata.promptTokenCount
              : undefined,
          outputTokens:
            typeof usageMetadata.candidatesTokenCount === 'number'
              ? usageMetadata.candidatesTokenCount
              : undefined,
          totalTokens:
            typeof usageMetadata.totalTokenCount === 'number'
              ? usageMetadata.totalTokenCount
              : undefined,
          raw: usageMetadata,
        },
      });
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
