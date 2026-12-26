export type WatchConditionKind = 'settled' | 'changed' | 'text_contains' | 'text_gone';

export interface WatchSample {
  signature: string;
  text?: string;
}

export type WatchSampleProvider = () => Promise<WatchSample | null>;

export interface WatchEvent {
  watchId: string;
  label: string;
  condition: WatchConditionKind;
  timestamp: number;
  detail: string;
}

export interface WatchConfig {
  id?: string;
  label: string;
  condition: WatchConditionKind;
  targetText?: string;
  intervalMs?: number;
  settleSamples?: number;
  maxDurationMs?: number;
  onTriggered?: (event: WatchEvent) => void;
}

export interface ActiveWatchInfo {
  id: string;
  label: string;
  condition: WatchConditionKind;
  targetText?: string;
  intervalMs: number;
  settleSamples: number;
  maxDurationMs: number;
  startedAt: number;
  sampleCount: number;
  lastSignature?: string;
}

export type WatchListener = (watches: ActiveWatchInfo[], event?: WatchEvent) => void;

interface InternalWatchState {
  id: string;
  label: string;
  condition: WatchConditionKind;
  targetText?: string;
  normalizedTargetText: string;
  intervalMs: number;
  settleSamples: number;
  maxDurationMs: number;
  startedAt: number;
  onTriggered?: (event: WatchEvent) => void;
  sampleProvider: WatchSampleProvider;
  timer: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
  sampleCount: number;
  baselineSignature?: string;
  lastSignature?: string;
  sawChange: boolean;
  stableCount: number;
  sawTargetText: boolean;
}

const DEFAULT_INTERVAL_MS = 1500;
const MIN_INTERVAL_MS = 250;
const DEFAULT_SETTLE_SAMPLES = 2;
const DEFAULT_MAX_DURATION_MS = 600_000;

function generateWatchId(): string {
  return `watch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function toPublicInfo(state: InternalWatchState): ActiveWatchInfo {
  return {
    id: state.id,
    label: state.label,
    condition: state.condition,
    ...(state.targetText !== undefined ? { targetText: state.targetText } : {}),
    intervalMs: state.intervalMs,
    settleSamples: state.settleSamples,
    maxDurationMs: state.maxDurationMs,
    startedAt: state.startedAt,
    sampleCount: state.sampleCount,
    ...(state.lastSignature !== undefined ? { lastSignature: state.lastSignature } : {}),
  };
}

/**
 * Passive screen watch mode ("Tell me when this build finishes").
 * Performs zero clicks, steals zero focus, and defaults to completely off.
 */
export class ScreenWatcher {
  private watches = new Map<string, InternalWatchState>();
  private listeners = new Set<WatchListener>();

  startWatch(config: WatchConfig, sampleProvider: WatchSampleProvider): string {
    const id =
      config.id && config.id.trim().length > 0 ? config.id.trim() : generateWatchId();

    if (this.watches.has(id)) {
      this.stopWatch(id);
    }

    const intervalMs = Math.max(
      MIN_INTERVAL_MS,
      Math.floor(config.intervalMs ?? DEFAULT_INTERVAL_MS)
    );
    const settleSamples = Math.max(
      1,
      Math.floor(config.settleSamples ?? DEFAULT_SETTLE_SAMPLES)
    );
    const maxDurationMs = Math.max(
      MIN_INTERVAL_MS,
      Math.floor(config.maxDurationMs ?? DEFAULT_MAX_DURATION_MS)
    );

    const state: InternalWatchState = {
      id,
      label: config.label,
      condition: config.condition,
      ...(config.targetText !== undefined ? { targetText: config.targetText } : {}),
      normalizedTargetText: config.targetText?.trim().toLowerCase() ?? '',
      intervalMs,
      settleSamples,
      maxDurationMs,
      startedAt: Date.now(),
      onTriggered: config.onTriggered,
      sampleProvider,
      timer: null,
      stopped: false,
      sampleCount: 0,
      sawChange: false,
      stableCount: 0,
      sawTargetText: false,
    };

    this.watches.set(id, state);
    this.notifyListeners();
    this.scheduleNextTick(state, 0);

    return id;
  }

  private scheduleNextTick(state: InternalWatchState, delayMs: number): void {
    if (state.stopped) return;

    const elapsed = Date.now() - state.startedAt;
    const remaining = state.maxDurationMs - elapsed;
    if (remaining <= 0) {
      this.stopWatch(state.id);
      return;
    }

    const nextDelay = Math.max(0, Math.min(delayMs, remaining));
    state.timer = setTimeout(() => {
      state.timer = null;
      void this.tick(state);
    }, nextDelay);
  }

  private async tick(state: InternalWatchState): Promise<void> {
    if (state.stopped) return;

    if (Date.now() - state.startedAt >= state.maxDurationMs) {
      this.stopWatch(state.id);
      return;
    }

    let sample: WatchSample | null = null;
    try {
      sample = await state.sampleProvider();
    } catch {
      sample = null;
    }

    if (state.stopped) return;

    if (sample !== null) {
      state.sampleCount += 1;
      const triggerDetail = this.evaluateSample(state, sample);
      if (triggerDetail !== null) {
        const event: WatchEvent = {
          watchId: state.id,
          label: state.label,
          condition: state.condition,
          timestamp: Date.now(),
          detail: triggerDetail,
        };
        this.removeWatch(state);
        if (state.onTriggered) {
          try {
            state.onTriggered(event);
          } catch {
            // Do not break watcher notifications if a callback throws.
          }
        }
        this.notifyListeners(event);
        return;
      }
    }

    if (Date.now() - state.startedAt >= state.maxDurationMs) {
      this.stopWatch(state.id);
      return;
    }

    this.scheduleNextTick(state, state.intervalMs);
  }

  private evaluateSample(state: InternalWatchState, sample: WatchSample): string | null {
    const signature = sample.signature;

    switch (state.condition) {
      case 'changed': {
        if (state.baselineSignature === undefined) {
          state.baselineSignature = signature;
          state.lastSignature = signature;
          return null;
        }
        state.lastSignature = signature;
        if (signature !== state.baselineSignature) {
          return `Screen signature changed from baseline.`;
        }
        return null;
      }

      case 'settled': {
        if (state.baselineSignature === undefined) {
          state.baselineSignature = signature;
          state.lastSignature = signature;
          return null;
        }
        if (signature !== state.lastSignature) {
          state.sawChange = true;
          state.lastSignature = signature;
          state.stableCount = 0;
          return null;
        }
        if (state.sawChange) {
          state.stableCount += 1;
          if (state.stableCount >= state.settleSamples) {
            return `Screen settled for ${state.stableCount} consecutive sample(s) after changing.`;
          }
        }
        return null;
      }

      case 'text_contains': {
        state.lastSignature = signature;
        if (!state.normalizedTargetText || sample.text === undefined) {
          return null;
        }
        if (sample.text.toLowerCase().includes(state.normalizedTargetText)) {
          return `Detected text "${state.targetText}" on screen.`;
        }
        return null;
      }

      case 'text_gone': {
        state.lastSignature = signature;
        if (!state.normalizedTargetText || sample.text === undefined) {
          return null;
        }
        const present = sample.text.toLowerCase().includes(state.normalizedTargetText);
        if (present) {
          state.sawTargetText = true;
          return null;
        }
        if (state.sawTargetText) {
          return `Previously visible text "${state.targetText}" disappeared from screen.`;
        }
        return null;
      }
    }
  }

  private removeWatch(state: InternalWatchState): void {
    state.stopped = true;
    if (state.timer !== null) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    this.watches.delete(state.id);
  }

  stopWatch(id: string): boolean {
    const state = this.watches.get(id);
    if (!state) return false;
    this.removeWatch(state);
    this.notifyListeners();
    return true;
  }

  stopAll(): void {
    if (this.watches.size === 0) return;
    for (const state of Array.from(this.watches.values())) {
      this.removeWatch(state);
    }
    this.notifyListeners();
  }

  getActiveWatches(): ActiveWatchInfo[] {
    return Array.from(this.watches.values()).map(toPublicInfo);
  }

  subscribe(listener: WatchListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(event?: WatchEvent): void {
    const snapshot = this.getActiveWatches();
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(snapshot, event);
      } catch {
        // Isolate listener failures.
      }
    }
  }
}

export const globalScreenWatcher = new ScreenWatcher();
