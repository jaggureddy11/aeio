/**
 * Visual Annotation & Virtual Cursor Engine for Skydive HUD overlays.
 *
 * Manages transient, auto-expiring screen annotations (highlights, circles,
 * arrows, callouts, click ripples, and numbered guide steps) plus virtual
 * cursor state, with best-effort sync to Tauri overlay commands.
 */

export type AnnotationKind =
  | 'highlight'
  | 'circle'
  | 'arrow'
  | 'callout'
  | 'ripple'
  | 'guide_step';

export interface OverlayAnnotation {
  id: string;
  kind: AnnotationKind;
  x: number;
  y: number;
  width?: number;
  height?: number;
  to_x?: number;
  to_y?: number;
  label?: string;
  color?: string;
  step_number?: number;
  expires_at_ms?: number;
}

export type VirtualCursorVisualState =
  | 'idle'
  | 'moving'
  | 'clicking'
  | 'pointing'
  | 'waiting';

export interface VirtualCursorState {
  x: number;
  y: number;
  state: VirtualCursorVisualState;
  label?: string;
  visible: boolean;
}

export interface AnnotationStoreState {
  annotations: OverlayAnnotation[];
  virtualCursor: VirtualCursorState;
  interactive: boolean;
}

export type AnnotationInput = Omit<OverlayAnnotation, 'id'> & { id?: string };

const DEFAULT_COLORS: Record<AnnotationKind, string> = {
  highlight: '#38bdf8',
  circle: '#22c55e',
  arrow: '#f59e0b',
  callout: '#a78bfa',
  ripple: '#38bdf8',
  guide_step: '#10b981',
};

const DEFAULT_CURSOR_STATE: VirtualCursorState = {
  x: 0,
  y: 0,
  state: 'idle',
  visible: false,
};

const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function cloneAnnotation(a: OverlayAnnotation): OverlayAnnotation {
  return { ...a };
}

function cloneState(
  annotations: OverlayAnnotation[],
  virtualCursor: VirtualCursorState,
  interactive: boolean
): AnnotationStoreState {
  return {
    annotations: annotations.map(cloneAnnotation),
    virtualCursor: { ...virtualCursor },
    interactive,
  };
}

export class AnnotationStore {
  private annotations: OverlayAnnotation[] = [];
  private virtualCursor: VirtualCursorState = { ...DEFAULT_CURSOR_STATE };
  private interactive = false;
  private listeners = new Set<(state: AnnotationStoreState) => void>();
  private pruneTimer: ReturnType<typeof setTimeout> | null = null;
  private unlistenTauri: (() => void) | null = null;
  private listeningStarted = false;

  constructor(options?: { autoListenTauri?: boolean }) {
    if (options?.autoListenTauri !== false && isTauri()) {
      void this.startTauriListener();
    }
  }

  public async startTauriListener(): Promise<void> {
    if (this.listeningStarted || !isTauri()) {
      return;
    }
    this.listeningStarted = true;
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const unlisten = await listen<
        OverlayAnnotation[] | { annotations?: OverlayAnnotation[]; interactive?: boolean }
      >('overlay-annotations-changed', (event) => {
        const payload = event.payload;
        if (Array.isArray(payload)) {
          this.annotations = payload.map(cloneAnnotation);
        } else if (payload && typeof payload === 'object') {
          if (Array.isArray(payload.annotations)) {
            this.annotations = payload.annotations.map(cloneAnnotation);
          }
          if (typeof payload.interactive === 'boolean') {
            this.interactive = payload.interactive;
          }
        }
        this.schedulePrune();
        this.notify();
      });
      this.unlistenTauri = unlisten;
    } catch {
      // Backend event may not be registered in early builds; stay in local mirror mode.
      this.listeningStarted = false;
    }
  }

  public dispose(): void {
    if (this.pruneTimer !== null) {
      clearTimeout(this.pruneTimer);
      this.pruneTimer = null;
    }
    if (this.unlistenTauri) {
      try {
        this.unlistenTauri();
      } catch {
        // Ignore teardown failures
      }
      this.unlistenTauri = null;
    }
    this.listeningStarted = false;
  }

  public getState(): AnnotationStoreState {
    this.pruneExpiredInternal(Date.now(), false);
    return cloneState(this.annotations, this.virtualCursor, this.interactive);
  }

  public subscribe(listener: (state: AnnotationStoreState) => void): () => void {
    this.listeners.add(listener);
    try {
      listener(this.getState());
    } catch (err) {
      console.error('[AnnotationStore] Subscriber error:', err);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public addAnnotation(input: AnnotationInput, ttlMs?: number): OverlayAnnotation {
    const now = Date.now();
    this.pruneExpiredInternal(now, false);

    const expiresAt =
      typeof ttlMs === 'number' && ttlMs > 0
        ? now + ttlMs
        : input.expires_at_ms;

    const annotation: OverlayAnnotation = {
      ...input,
      id: input.id || generateId(input.kind),
      color: input.color || DEFAULT_COLORS[input.kind],
      expires_at_ms: expiresAt,
    };

    const existingIdx = this.annotations.findIndex((a) => a.id === annotation.id);
    if (existingIdx >= 0) {
      this.annotations[existingIdx] = annotation;
    } else {
      this.annotations.push(annotation);
    }

    this.schedulePrune();
    this.notify();
    void this.syncAnnotationsToBackend();
    return cloneAnnotation(annotation);
  }

  public setAnnotations(list: OverlayAnnotation[]): void {
    this.annotations = list.map((item) => ({
      ...item,
      id: item.id || generateId(item.kind),
      color: item.color || DEFAULT_COLORS[item.kind],
    }));
    this.pruneExpiredInternal(Date.now(), false);
    this.schedulePrune();
    this.notify();
    void this.syncAnnotationsToBackend();
  }

  public removeAnnotation(id: string): boolean {
    const before = this.annotations.length;
    this.annotations = this.annotations.filter((a) => a.id !== id);
    if (this.annotations.length === before) {
      return false;
    }
    this.schedulePrune();
    this.notify();
    void this.syncAnnotationsToBackend();
    return true;
  }

  public clear(): void {
    this.annotations = [];
    if (this.pruneTimer !== null) {
      clearTimeout(this.pruneTimer);
      this.pruneTimer = null;
    }
    this.notify();
    if (isTauri()) {
      void this.invokeSafe('clear_overlay_annotations');
    }
  }

  public setVirtualCursor(cursor: VirtualCursorState | Partial<VirtualCursorState>): void {
    this.virtualCursor = {
      ...this.virtualCursor,
      ...cursor,
    };
    this.notify();
    if (isTauri()) {
      void this.invokeSafe('set_virtual_cursor', { cursor: { ...this.virtualCursor } });
    }
  }

  public hideVirtualCursor(): void {
    this.setVirtualCursor({
      visible: false,
      state: 'idle',
      label: undefined,
    });
  }

  public setInteractive(interactive: boolean): void {
    this.interactive = Boolean(interactive);
    this.notify();
    if (isTauri()) {
      void this.invokeSafe('set_overlay_interactive', { interactive: this.interactive });
    }
  }

  public pruneExpired(now: number = Date.now()): number {
    return this.pruneExpiredInternal(now, true);
  }

  public showHighlight(
    x: number,
    y: number,
    width: number,
    height: number,
    label?: string,
    ttlMs: number = 4000
  ): OverlayAnnotation {
    return this.addAnnotation(
      {
        kind: 'highlight',
        x,
        y,
        width,
        height,
        label,
        color: DEFAULT_COLORS.highlight,
      },
      ttlMs
    );
  }

  public showCircle(
    x: number,
    y: number,
    radius: number,
    label?: string,
    ttlMs: number = 4000
  ): OverlayAnnotation {
    const diameter = Math.max(8, radius * 2);
    return this.addAnnotation(
      {
        kind: 'circle',
        x,
        y,
        width: diameter,
        height: diameter,
        label,
        color: DEFAULT_COLORS.circle,
      },
      ttlMs
    );
  }

  public showArrow(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    label?: string,
    ttlMs: number = 4000
  ): OverlayAnnotation {
    return this.addAnnotation(
      {
        kind: 'arrow',
        x: fromX,
        y: fromY,
        to_x: toX,
        to_y: toY,
        label,
        color: DEFAULT_COLORS.arrow,
      },
      ttlMs
    );
  }

  public showCallout(
    x: number,
    y: number,
    label: string,
    ttlMs: number = 5000
  ): OverlayAnnotation {
    return this.addAnnotation(
      {
        kind: 'callout',
        x,
        y,
        label,
        color: DEFAULT_COLORS.callout,
      },
      ttlMs
    );
  }

  public showClickRipple(x: number, y: number, ttlMs: number = 700): OverlayAnnotation {
    return this.addAnnotation(
      {
        kind: 'ripple',
        x,
        y,
        width: 44,
        height: 44,
        color: DEFAULT_COLORS.ripple,
      },
      ttlMs
    );
  }

  public showGuideStep(
    stepNumber: number,
    x: number,
    y: number,
    label: string,
    ttlMs: number = 8000
  ): OverlayAnnotation {
    return this.addAnnotation(
      {
        kind: 'guide_step',
        x,
        y,
        step_number: stepNumber,
        label,
        color: DEFAULT_COLORS.guide_step,
      },
      ttlMs
    );
  }

  private pruneExpiredInternal(now: number, notifyOnChange: boolean): number {
    const before = this.annotations.length;
    this.annotations = this.annotations.filter(
      (a) => typeof a.expires_at_ms !== 'number' || a.expires_at_ms > now
    );
    const removed = before - this.annotations.length;
    if (removed > 0 && notifyOnChange) {
      this.schedulePrune();
      this.notify();
      void this.syncAnnotationsToBackend();
    }
    return removed;
  }

  private schedulePrune(): void {
    if (this.pruneTimer !== null) {
      clearTimeout(this.pruneTimer);
      this.pruneTimer = null;
    }

    const now = Date.now();
    let soonest = Infinity;
    for (const a of this.annotations) {
      if (typeof a.expires_at_ms === 'number' && a.expires_at_ms < soonest) {
        soonest = a.expires_at_ms;
      }
    }

    if (!Number.isFinite(soonest)) {
      return;
    }

    const delay = Math.max(20, soonest - now);
    this.pruneTimer = setTimeout(() => {
      this.pruneTimer = null;
      this.pruneExpiredInternal(Date.now(), true);
    }, delay);

    // Avoid keeping Node/Vitest processes alive solely for visual TTL pruning.
    if (
      typeof this.pruneTimer === 'object' &&
      this.pruneTimer !== null &&
      typeof (this.pruneTimer as { unref?: () => void }).unref === 'function'
    ) {
      (this.pruneTimer as { unref: () => void }).unref();
    }
  }

  private notify(): void {
    const snapshot = cloneState(this.annotations, this.virtualCursor, this.interactive);
    this.listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch (err) {
        console.error('[AnnotationStore] Listener error:', err);
      }
    });
  }

  private async syncAnnotationsToBackend(): Promise<void> {
    if (!isTauri()) {
      return;
    }
    await this.invokeSafe('set_overlay_annotations', {
      annotations: this.annotations.map(cloneAnnotation),
    });
  }

  private async invokeSafe(command: string, args?: Record<string, unknown>): Promise<void> {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke(command, args);
    } catch {
      // Best-effort sync; backend command may be unavailable in tests or older builds.
    }
  }
}

export const globalAnnotationStore = new AnnotationStore();
