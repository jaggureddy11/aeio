/**
 * Full-Duplex Multimodal Realtime Provider Types
 * Shared contract for OpenAI Realtime API and Gemini Live API adapters.
 */

export type RealtimeProviderId = 'openai_realtime' | 'gemini_live';

export type RealtimeModality = 'text' | 'audio';

export type RealtimeSpeedMode = 'default' | 'fastest';

export interface RealtimeToolDefinition {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

export interface RealtimeSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
}

export interface RealtimeTransport {
  createSocket(url: string, protocols?: string | string[]): RealtimeSocketLike;
}

export interface RealtimeSessionConfig {
  apiKey?: string;
  model?: string;
  systemInstruction?: string;
  voice?: string;
  tools?: RealtimeToolDefinition[];
  modalities?: RealtimeModality[];
  speedMode?: RealtimeSpeedMode;
  sampleRate?: number;
  vadThreshold?: number;
  silenceDurationMs?: number;
  transport?: RealtimeTransport;
}

export interface RealtimeUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  raw?: unknown;
}

export type RealtimeEvent =
  | {
      type: 'connected';
      provider: RealtimeProviderId;
      model: string;
      sessionId?: string;
    }
  | {
      type: 'disconnected';
      provider: RealtimeProviderId;
      code?: number;
      reason?: string;
    }
  | {
      type: 'transcript_delta';
      role: 'user' | 'assistant';
      text: string;
      itemId?: string;
    }
  | {
      type: 'transcript_done';
      role: 'user' | 'assistant';
      text: string;
      itemId?: string;
    }
  | {
      type: 'audio_delta';
      audioBase64: string;
      mimeType: string;
      itemId?: string;
    }
  | {
      type: 'tool_call';
      callId: string;
      name: string;
      arguments: Record<string, unknown>;
      rawArguments?: string;
    }
  | {
      type: 'interrupted';
      reason?: string;
    }
  | {
      type: 'error';
      message: string;
      code?: string;
      fatal?: boolean;
    }
  | {
      type: 'usage';
      usage: RealtimeUsage;
    };

export type RealtimeEventListener = (event: RealtimeEvent) => void;

export interface RealtimeClient {
  readonly provider: RealtimeProviderId;
  readonly model: string;
  isConnected(): boolean;
  connect(): Promise<void>;
  subscribe(listener: RealtimeEventListener): () => void;
  sendAudioChunk(pcm16Base64: string, sampleRate?: number): void;
  sendImageFrame(base64: string, mimeType?: string): void;
  sendText(text: string): void;
  sendToolResult(callId: string, output: unknown, name?: string): void;
  interrupt(): void;
  close(): void;
}

export const SOCKET_OPEN = 1;

export function createBrowserWebSocketTransport(): RealtimeTransport {
  return {
    createSocket(url: string, protocols?: string | string[]): RealtimeSocketLike {
      if (typeof WebSocket === 'undefined') {
        throw new Error('WebSocket is not available in this runtime.');
      }
      const ws = protocols !== undefined ? new WebSocket(url, protocols) : new WebSocket(url);
      return ws as unknown as RealtimeSocketLike;
    },
  };
}

export function stripDataUrlPrefix(base64: string): string {
  const idx = base64.indexOf(',');
  if (base64.startsWith('data:') && idx !== -1) {
    return base64.slice(idx + 1).trim();
  }
  return base64.trim();
}
