/**
 * Ephemeral Live Desktop Screen Stream
 *
 * Continuously schedules desktop frames into a strictly in-memory ring buffer.
 * - Never writes frames to disk.
 * - Never stores raw base64 payloads in localStorage.
 * - Uses Tauri backend commands when running inside the desktop shell and
 *   supports an injectable frameProvider for browser/test environments.
 */

export type ScreenStreamSpeedMode = 'default' | 'fastest';

export interface LiveScreenFrame {
  id: string;
  base64: string;
  mimeType: string;
  width?: number;
  height?: number;
  timestamp: number;
  signature: string;
  sequence: number;
  source: 'tauri' | 'provider';
}

export interface LiveScreenFrameInput {
  base64: string;
  mimeType?: string;
  width?: number;
  height?: number;
  timestamp?: number;
}

export interface LiveScreenStreamMetrics {
  isRunning: boolean;
  isSupported: boolean;
  mode: 'tauri' | 'provider' | 'unsupported';
  speedMode: ScreenStreamSpeedMode;
  fps: number;
  maxBufferSize: number;
  bufferSize: number;
  framesCaptured: number;
  framesSkippedUnchanged: number;
  framesDroppedStale: number;
  lastCaptureLatencyMs: number | null;
  lastFrameAt: number | null;
  lastError: string | null;
}

export type LiveScreenStreamListener = (
  frame: LiveScreenFrame,
  metrics: LiveScreenStreamMetrics
) => void;

export type FrameProvider = () =>
  | Promise<LiveScreenFrameInput | string | null>
  | LiveScreenFrameInput
  | string
  | null;

export interface LiveScreenStreamOptions {
  speedMode?: ScreenStreamSpeedMode;
  fps?: number;
  maxBufferSize?: number;
  frameProvider?: FrameProvider;
}

const SPEED_MODE_DEFAULTS: Record<
  ScreenStreamSpeedMode,
  { fps: number; maxBufferSize: number }
> = {
  default: { fps: 2, maxBufferSize: 4 },
  fastest: { fps: 6, maxBufferSize: 8 },
};

const MIN_FPS = 0.5;
const MAX_FPS = 10;

function clampFps(fps: number): number {
  if (!Number.isFinite(fps)) return SPEED_MODE_DEFAULTS.default.fps;
  return Math.min(MAX_FPS, Math.max(MIN_FPS, fps));
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Computes a fast, deterministic content signature for a base64 frame string.
 * Used to skip identical consecutive frames without retaining previous payloads.
 */
export function computeFrameSignature(base64: string): string {
  const len = base64.length;
  if (len === 0) return '0:0:0';

  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;

  // Full scan for small payloads; bounded stride + head/tail sampling for large frames.
  if (len <= 4096) {
    for (let i = 0; i < len; i++) {
      const c = base64.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c + (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
  } else {
    const sampleEdge = 512;
    for (let i = 0; i < sampleEdge; i++) {
      const head = base64.charCodeAt(i);
      const tail = base64.charCodeAt(len - 1 - i);
      h1 ^= head;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= tail;
      h2 = Math.imul(h2, 0x85ebca6b);
    }

    const stride = Math.max(1, Math.floor(len / 512));
    for (let i = 0; i < len; i += stride) {
      const c = base64.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c ^ (i & 0xffff);
      h2 = Math.imul(h2, 0x27d4eb2d);
    }
  }

  return `${len}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

function normalizeFrameInput(
  raw: unknown
): LiveScreenFrameInput | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed ? { base64: trimmed, mimeType: 'image/jpeg' } : null;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const candidate =
      typeof obj.base64 === 'string'
        ? obj.base64
        : typeof obj.data === 'string'
        ? obj.data
        : typeof obj.frame === 'string'
        ? obj.frame
        : '';
    if (!candidate.trim()) return null;

    const mimeType =
      typeof obj.mimeType === 'string'
        ? obj.mimeType
        : typeof obj.mime_type === 'string'
        ? obj.mime_type
        : 'image/jpeg';

    return {
      base64: candidate.trim(),
      mimeType,
      width: typeof obj.width === 'number' ? obj.width : undefined,
      height: typeof obj.height === 'number' ? obj.height : undefined,
      timestamp: typeof obj.timestamp === 'number' ? obj.timestamp : undefined,
    };
  }
  return null;
}

export class LiveScreenStream {
  private buffer: LiveScreenFrame[] = [];
  private listeners: Set<LiveScreenStreamListener> = new Set();
  private speedMode: ScreenStreamSpeedMode;
  private fps: number;
  private maxBufferSize: number;
  private frameProvider: FrameProvider | null;
  private isRunning = false;
  private mode: 'tauri' | 'provider' | 'unsupported' = 'unsupported';
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private unlistenTauriEvent: (() => void) | null = null;
  private pollInFlight = false;
  private sequence = 0;
  private lastSignature: string | null = null;
  private framesCaptured = 0;
  private framesSkippedUnchanged = 0;
  private framesDroppedStale = 0;
  private lastCaptureLatencyMs: number | null = null;
  private lastFrameAt: number | null = null;
  private lastError: string | null = null;
  private startGeneration = 0;

  constructor(options: LiveScreenStreamOptions = {}) {
    this.speedMode = options.speedMode ?? 'default';
    const defaults = SPEED_MODE_DEFAULTS[this.speedMode];
    this.fps = clampFps(options.fps ?? defaults.fps);
    this.maxBufferSize = Math.max(1, Math.floor(options.maxBufferSize ?? defaults.maxBufferSize));
    this.frameProvider = options.frameProvider ?? null;
    this.mode = this.resolveMode();
  }

  private resolveMode(): 'tauri' | 'provider' | 'unsupported' {
    if (this.frameProvider) return 'provider';
    if (isTauriRuntime()) return 'tauri';
    return 'unsupported';
  }

  public setFrameProvider(provider: FrameProvider | null): void {
    this.frameProvider = provider;
    if (!this.isRunning) {
      this.mode = this.resolveMode();
    }
  }

  public async start(options?: Partial<LiveScreenStreamOptions>): Promise<boolean> {
    if (options) {
      if (options.frameProvider !== undefined) {
        this.frameProvider = options.frameProvider;
      }
      if (options.speedMode !== undefined || options.fps !== undefined) {
        const nextMode = options.speedMode ?? this.speedMode;
        this.applySpeedConfig(nextMode, options.fps, options.maxBufferSize);
      } else if (options.maxBufferSize !== undefined) {
        this.maxBufferSize = Math.max(1, Math.floor(options.maxBufferSize));
        this.trimBuffer();
      }
    }

    if (this.isRunning) {
      this.restartPollTimer();
      return true;
    }

    const gen = ++this.startGeneration;
    this.lastError = null;
    this.mode = this.resolveMode();

    if (this.mode === 'unsupported') {
      this.isRunning = false;
      this.lastError =
        'Live screen stream unavailable outside Tauri desktop without a frameProvider.';
      return false;
    }

    if (this.mode === 'tauri') {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const { listen } = await import('@tauri-apps/api/event');

        if (gen !== this.startGeneration) return false;

        await invoke('start_screen_stream', {
          fps: this.fps,
        });

        const unlisten = await listen<unknown>('screen-stream-frame', (event) => {
          if (!this.isRunning) return;
          const inline = normalizeFrameInput(event.payload);
          if (inline) {
            this.ingestFrame(inline, 'tauri');
          } else {
            void this.pollOnce();
          }
        });

        if (gen !== this.startGeneration) {
          unlisten();
          invoke('stop_screen_stream').catch(() => {});
          return false;
        }

        this.unlistenTauriEvent = unlisten;
      } catch (err) {
        this.isRunning = false;
        this.lastError = err instanceof Error ? err.message : String(err);
        return false;
      }
    }

    this.isRunning = true;
    this.restartPollTimer();
    void this.pollOnce();
    return true;
  }

  public async stop(): Promise<void> {
    this.startGeneration++;
    const wasTauri = this.mode === 'tauri' && this.isRunning;
    this.isRunning = false;

    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    if (this.unlistenTauriEvent) {
      try {
        this.unlistenTauriEvent();
      } catch {
        // Ignore listener teardown errors
      }
      this.unlistenTauriEvent = null;
    }

    if (wasTauri && isTauriRuntime()) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('stop_screen_stream');
      } catch {
        // Backend command may already be stopped or unavailable
      }
    }
  }

  public setSpeedMode(
    speedMode: ScreenStreamSpeedMode,
    fpsOverride?: number
  ): void {
    this.applySpeedConfig(speedMode, fpsOverride);

    if (this.isRunning) {
      this.restartPollTimer();
      if (this.mode === 'tauri' && isTauriRuntime()) {
        import('@tauri-apps/api/core')
          .then(({ invoke }) =>
            invoke('start_screen_stream', {
              fps: this.fps,
            })
          )
          .catch((err) => {
            this.lastError = err instanceof Error ? err.message : String(err);
          });
      }
    }
  }

  public getLatestFrame(): LiveScreenFrame | null {
    return this.buffer.length > 0 ? this.buffer[this.buffer.length - 1] : null;
  }

  public getRecentFrames(limit?: number): LiveScreenFrame[] {
    if (limit === undefined || limit >= this.buffer.length) {
      return [...this.buffer];
    }
    if (limit <= 0) return [];
    return this.buffer.slice(this.buffer.length - limit);
  }

  public getMetrics(): LiveScreenStreamMetrics {
    const resolvedMode = this.isRunning ? this.mode : this.resolveMode();
    return {
      isRunning: this.isRunning,
      isSupported: resolvedMode !== 'unsupported',
      mode: resolvedMode,
      speedMode: this.speedMode,
      fps: this.fps,
      maxBufferSize: this.maxBufferSize,
      bufferSize: this.buffer.length,
      framesCaptured: this.framesCaptured,
      framesSkippedUnchanged: this.framesSkippedUnchanged,
      framesDroppedStale: this.framesDroppedStale,
      lastCaptureLatencyMs: this.lastCaptureLatencyMs,
      lastFrameAt: this.lastFrameAt,
      lastError: this.lastError,
    };
  }

  public subscribe(listener: LiveScreenStreamListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public clearBuffer(): void {
    this.buffer = [];
    this.lastSignature = null;
  }

  private applySpeedConfig(
    speedMode: ScreenStreamSpeedMode,
    fpsOverride?: number,
    maxBufferOverride?: number
  ): void {
    this.speedMode = speedMode;
    const defaults = SPEED_MODE_DEFAULTS[speedMode];
    this.fps = clampFps(fpsOverride ?? defaults.fps);
    this.maxBufferSize = Math.max(
      1,
      Math.floor(maxBufferOverride ?? defaults.maxBufferSize)
    );
    this.trimBuffer();
  }

  private restartPollTimer(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    const intervalMs = Math.max(50, Math.round(1000 / this.fps));
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, intervalMs);
  }

  public async pollOnce(): Promise<void> {
    if (!this.isRunning) return;
    if (this.pollInFlight) {
      this.framesDroppedStale++;
      return;
    }
    this.pollInFlight = true;
    const captureStart =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    try {
      if (this.mode === 'provider' && this.frameProvider) {
        const raw = await this.frameProvider();
        const captureEnd =
          typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now();
        this.lastCaptureLatencyMs = Math.max(0, Math.round((captureEnd - captureStart) * 100) / 100);
        const input = normalizeFrameInput(raw);
        if (input && this.isRunning) {
          this.ingestFrame(input, 'provider');
        }
      } else if (this.mode === 'tauri' && isTauriRuntime()) {
        const { invoke } = await import('@tauri-apps/api/core');
        const raw = await invoke<unknown>('get_latest_frame');
        const captureEnd =
          typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now();
        this.lastCaptureLatencyMs = Math.max(0, Math.round((captureEnd - captureStart) * 100) / 100);
        const input = normalizeFrameInput(raw);
        if (input && this.isRunning) {
          this.ingestFrame(input, 'tauri');
        }
      }
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      this.pollInFlight = false;
    }
  }

  private ingestFrame(
    input: LiveScreenFrameInput,
    source: 'tauri' | 'provider'
  ): boolean {
    const signature = computeFrameSignature(input.base64);
    if (this.lastSignature !== null && this.lastSignature === signature) {
      this.framesSkippedUnchanged++;
      return false;
    }

    const timestamp = input.timestamp ?? Date.now();
    const sequence = ++this.sequence;
    const frame: LiveScreenFrame = {
      id: `frame-${sequence}-${timestamp}`,
      base64: input.base64,
      mimeType: input.mimeType || 'image/jpeg',
      width: input.width,
      height: input.height,
      timestamp,
      signature,
      sequence,
      source,
    };

    this.lastSignature = signature;
    this.framesCaptured++;
    this.lastFrameAt = timestamp;
    this.buffer.push(frame);
    this.trimBuffer();

    const metrics = this.getMetrics();
    this.listeners.forEach((listener) => {
      try {
        listener(frame, metrics);
      } catch {
        // Isolate subscriber errors so the stream continues running
      }
    });

    return true;
  }

  private trimBuffer(): void {
    while (this.buffer.length > this.maxBufferSize) {
      this.buffer.shift();
      this.framesDroppedStale++;
    }
  }
}

export const globalLiveScreenStream = new LiveScreenStream();
