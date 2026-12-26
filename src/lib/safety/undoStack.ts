import { isHaltActive } from './killSwitch';
import { globalSkydiveSession } from './skydiveSession';

export type ReversibleActionKind =
  | 'type_text'
  | 'file_write'
  | 'volume_change'
  | 'window_tile'
  | 'app_open'
  | 'key_combo';

export interface UndoInverseResult {
  ok: boolean;
  message: string;
}

export interface UndoEntry {
  id: string;
  kind: ReversibleActionKind;
  summary: string;
  timestamp: number;
  inverse: () => Promise<UndoInverseResult>;
  undone?: boolean;
}

export interface UndoEntryInput {
  id?: string;
  kind: ReversibleActionKind;
  summary: string;
  timestamp?: number;
  inverse: () => Promise<UndoInverseResult>;
}

export interface UndoLastResult {
  undone: boolean;
  entry?: UndoEntry;
  message: string;
}

const DEFAULT_MAX_ENTRIES = 30;

function generateUndoId(): string {
  return `undo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Bounded action-level undo stack allowing zero-AI-cost reversal of
 * recent computer-control actions (e.g., "undo that").
 */
export class UndoStack {
  private readonly maxEntries: number;
  private entries: UndoEntry[] = [];
  private undoingIds = new Set<string>();
  private listeners = new Set<() => void>();

  constructor(maxEntries: number = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch (err) {
        console.error('[UndoStack] Listener error:', err);
      }
    });
  }

  push(entryInput: UndoEntryInput): string {
    const id =
      entryInput.id && entryInput.id.trim().length > 0
        ? entryInput.id.trim()
        : generateUndoId();

    const entry: UndoEntry = {
      id,
      kind: entryInput.kind,
      summary: entryInput.summary,
      timestamp: entryInput.timestamp ?? Date.now(),
      inverse: entryInput.inverse,
      undone: false,
    };

    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }

    this.notify();
    return id;
  }

  /**
   * Returns the most recent entry that has not yet been undone.
   */
  peek(): UndoEntry | undefined {
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      if (!this.entries[i].undone) {
        return { ...this.entries[i] };
      }
    }
    return undefined;
  }

  /**
   * Returns a snapshot of entries ordered most recent first.
   */
  list(): UndoEntry[] {
    return [...this.entries].reverse().map((entry) => ({ ...entry }));
  }

  clear(): void {
    this.entries = [];
    this.undoingIds.clear();
    this.notify();
  }

  /**
   * Invokes the inverse handler of the most recent non-undone entry.
   * Marks the entry undone only when inverse() resolves with ok: true.
   */
  async undoLast(): Promise<UndoLastResult> {
    if (isHaltActive()) {
      return {
        undone: false,
        message: 'Undo refused: Emergency Kill Switch is tripped.',
      };
    }
    const sessionMode = globalSkydiveSession.getState().mode;
    if (sessionMode === 'paused' || sessionMode === 'halted') {
      return {
        undone: false,
        message: `Undo refused: Skydive session is ${sessionMode}.`,
      };
    }

    let target: UndoEntry | undefined;
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      if (!this.entries[i].undone) {
        target = this.entries[i];
        break;
      }
    }

    if (!target) {
      return {
        undone: false,
        message: 'Nothing to undo.',
      };
    }

    if (this.undoingIds.has(target.id)) {
      return {
        undone: false,
        entry: { ...target },
        message: `Undo already in progress for: ${target.summary}`,
      };
    }

    this.undoingIds.add(target.id);
    try {
      const result = await target.inverse();
      if (result && result.ok) {
        target.undone = true;
        this.notify();
        return {
          undone: true,
          entry: { ...target },
          message: result.message,
        };
      }
      return {
        undone: false,
        entry: { ...target },
        message: result?.message || `Failed to undo: ${target.summary}`,
      };
    } catch (err) {
      const errorText = err instanceof Error ? err.message : String(err);
      return {
        undone: false,
        entry: { ...target },
        message: `Undo failed for "${target.summary}": ${errorText}`,
      };
    } finally {
      this.undoingIds.delete(target.id);
    }
  }
}

/**
 * Convenience factory for reversing typed text via backspace count or editor undo.
 */
export function createTextUndoEntry(
  charCount: number,
  sendBackspaceOrUndo: (count: number) => Promise<UndoInverseResult | void>
): UndoEntryInput {
  const safeCount = Math.max(0, Math.floor(charCount));
  return {
    kind: 'type_text',
    summary: `Typed ${safeCount} character${safeCount === 1 ? '' : 's'}`,
    inverse: async (): Promise<UndoInverseResult> => {
      if (safeCount === 0) {
        return { ok: false, message: 'No characters to remove.' };
      }
      const res = await sendBackspaceOrUndo(safeCount);
      if (res) {
        return res;
      }
      return {
        ok: true,
        message: `Reverted ${safeCount} typed character${safeCount === 1 ? '' : 's'}.`,
      };
    },
  };
}

/**
 * Convenience factory for restoring a previous system volume level (0-100).
 */
export function createVolumeUndoEntry(
  previousVolume: number,
  setVolumeFn: (volume: number) => Promise<UndoInverseResult | void>
): UndoEntryInput {
  const clamped = Math.max(0, Math.min(100, Math.round(previousVolume)));
  return {
    kind: 'volume_change',
    summary: `Restore volume to ${clamped}%`,
    inverse: async (): Promise<UndoInverseResult> => {
      const res = await setVolumeFn(clamped);
      if (res) {
        return res;
      }
      return {
        ok: true,
        message: `Volume restored to ${clamped}%.`,
      };
    },
  };
}

export const globalUndoStack = new UndoStack();
