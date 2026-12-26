export type DispatchDisposition =
  | 'not_dispatched'
  | 'already_satisfied'
  | 'dispatched'
  | 'partial'
  | 'uncertain';

export type VerificationState = 'pending' | 'verified' | 'failed' | 'skipped';

export interface DispatchRecord {
  id: string;
  stepNumber: number;
  tool: string;
  targetAppBundleId?: string;
  disposition: DispatchDisposition;
  verification: VerificationState;
  startedAt: number;
  finishedAt?: number;
  note?: string;
}

const DEFAULT_MAX_RECORDS = 200;

function generateDispatchId(): string {
  return `disp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function cloneRecord(record: DispatchRecord): DispatchRecord {
  return { ...record };
}

/**
 * DeskDive-style 5-state execution lineage tracker separating action dispatch
 * disposition from post-action verification outcome.
 */
export class DispatchTracker {
  private readonly maxRecords: number;
  private records: DispatchRecord[] = [];
  private byId = new Map<string, DispatchRecord>();
  private listeners = new Set<() => void>();

  constructor(maxRecords: number = DEFAULT_MAX_RECORDS) {
    this.maxRecords = Math.max(1, Math.floor(maxRecords));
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
        console.error('[DispatchTracker] Listener error:', err);
      }
    });
  }

  begin(stepNumber: number, tool: string, targetAppBundleId?: string): string {
    const id = generateDispatchId();
    const record: DispatchRecord = {
      id,
      stepNumber,
      tool,
      ...(targetAppBundleId !== undefined ? { targetAppBundleId } : {}),
      disposition: 'not_dispatched',
      verification: 'pending',
      startedAt: Date.now(),
    };

    this.records.push(record);
    this.byId.set(id, record);

    while (this.records.length > this.maxRecords) {
      const evicted = this.records.shift();
      if (evicted) {
        this.byId.delete(evicted.id);
      }
    }

    this.notify();
    return id;
  }

  markDisposition(
    id: string,
    disposition: DispatchDisposition,
    note?: string
  ): DispatchRecord | null {
    const record = this.byId.get(id);
    if (!record) return null;

    record.disposition = disposition;
    if (note !== undefined) {
      record.note = note;
    }
    this.notify();
    return cloneRecord(record);
  }

  markVerification(
    id: string,
    verification: VerificationState,
    note?: string
  ): DispatchRecord | null {
    const record = this.byId.get(id);
    if (!record) return null;

    record.verification = verification;
    if (verification !== 'pending') {
      record.finishedAt = Date.now();
    }
    if (note !== undefined) {
      record.note = note;
    }
    this.notify();
    return cloneRecord(record);
  }

  getRecord(id: string): DispatchRecord | null {
    const record = this.byId.get(id);
    return record ? cloneRecord(record) : null;
  }

  /**
   * Returns recent records ordered most recent first.
   */
  getRecent(limit?: number): DispatchRecord[] {
    const reversed = [...this.records].reverse();
    if (limit !== undefined) {
      const safeLimit = Math.max(0, Math.floor(limit));
      return reversed.slice(0, safeLimit).map(cloneRecord);
    }
    return reversed.map(cloneRecord);
  }

  getUncertainCount(): number {
    let count = 0;
    for (const record of this.records) {
      if (record.disposition === 'uncertain') {
        count += 1;
      }
    }
    return count;
  }

  clear(): void {
    this.records = [];
    this.byId.clear();
    this.notify();
  }
}

export const globalDispatchTracker = new DispatchTracker();
