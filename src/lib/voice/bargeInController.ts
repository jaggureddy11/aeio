/**
 * Unified Barge-In & Multimodal Turn Coordinator (Skydive Parity)
 *
 * Maintains a single timeline across voice, text, and system turns so users can
 * seamlessly interrupt speaking TTS or steer active agent tasks via voice OR text
 * without resetting session state.
 */

import { stopJARVISSpeaking } from './voiceEngine';

export type TurnSource = 'voice' | 'text' | 'system';
export type TurnRole = 'user' | 'assistant';

export interface MultimodalTurn {
  id: string;
  source: TurnSource;
  role: TurnRole;
  text: string;
  timestamp: number;
  interrupted?: boolean;
  streaming?: boolean;
}

export type BargeInReason =
  | 'voice_speech'
  | 'text_interrupt'
  | 'manual'
  | 'realtime_vad';

export type BargeInEvent =
  | {
      type: 'barge_in';
      reason: BargeInReason;
      timestamp: number;
      interruptedTurnId?: string;
      rmsEnergy?: number;
      text?: string;
    }
  | {
      type: 'turns_updated';
      turns: MultimodalTurn[];
    }
  | {
      type: 'state_changed';
      assistantSpeaking: boolean;
      taskActive: boolean;
    };

export type BargeInListener = (event: BargeInEvent) => void;

export interface BargeInHooks {
  onCancelTts?: () => void | Promise<void>;
  onInterruptRealtime?: () => void | Promise<void>;
  onSteerActiveTask?: (payload: {
    reason: BargeInReason;
    text?: string;
    timestamp: number;
  }) => void | Promise<void>;
  onSubmitText?: (text: string) => void | Promise<void>;
}

export interface BargeInControllerOptions {
  echoCooldownMs?: number;
  bargeInThreshold?: number;
  hooks?: BargeInHooks;
}

function safeInvoke(fn: (() => unknown) | undefined): void {
  if (!fn) return;
  try {
    const result = fn();
    if (result && typeof (result as Promise<unknown>).catch === 'function') {
      (result as Promise<unknown>).catch(() => {});
    }
  } catch {
    // Prevent hook exceptions from disrupting turn coordination
  }
}

export class BargeInController {
  private turns: MultimodalTurn[] = [];
  private listeners: Set<BargeInListener> = new Set();
  private hooks: BargeInHooks;
  private echoCooldownMs: number;
  private bargeInThreshold: number;
  private assistantSpeaking = false;
  private taskActive = false;
  private lastBargeInAt = 0;
  private lastAssistantSpeechEndedAt = 0;
  private turnSeq = 0;

  constructor(options: BargeInControllerOptions = {}) {
    this.echoCooldownMs = Math.max(0, options.echoCooldownMs ?? 400);
    this.bargeInThreshold = Math.max(0, options.bargeInThreshold ?? 0.035);
    this.hooks = {
      onCancelTts: () => stopJARVISSpeaking(),
      ...options.hooks,
    };
  }

  public registerHooks(hooks: BargeInHooks): void {
    this.hooks = {
      ...this.hooks,
      ...hooks,
    };
  }

  public subscribe(listener: BargeInListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getTurns(): MultimodalTurn[] {
    return this.turns.map((t) => ({ ...t }));
  }

  public clearTurns(): void {
    this.turns = [];
    this.emit({ type: 'turns_updated', turns: [] });
  }

  public setEchoCooldownMs(ms: number): void {
    this.echoCooldownMs = Math.max(0, Number.isFinite(ms) ? ms : 400);
  }

  public setBargeInThreshold(threshold: number): void {
    this.bargeInThreshold = Math.max(0, Number.isFinite(threshold) ? threshold : 0.035);
  }

  public setAssistantSpeaking(speaking: boolean): void {
    if (this.assistantSpeaking === speaking) return;
    if (this.assistantSpeaking && !speaking) {
      this.lastAssistantSpeechEndedAt = Date.now();
    }
    this.assistantSpeaking = speaking;
    this.emit({
      type: 'state_changed',
      assistantSpeaking: this.assistantSpeaking,
      taskActive: this.taskActive,
    });
  }

  public setTaskActive(active: boolean): void {
    if (this.taskActive === active) return;
    this.taskActive = active;
    this.emit({
      type: 'state_changed',
      assistantSpeaking: this.assistantSpeaking,
      taskActive: this.taskActive,
    });
  }

  public isAssistantSpeaking(): boolean {
    return this.assistantSpeaking;
  }

  public isTaskActive(): boolean {
    return this.taskActive;
  }

  public appendTurn(
    turn: Omit<MultimodalTurn, 'id' | 'timestamp'> & { id?: string; timestamp?: number }
  ): MultimodalTurn {
    const entry: MultimodalTurn = {
      id: turn.id ?? `turn-${++this.turnSeq}-${Date.now()}`,
      source: turn.source,
      role: turn.role,
      text: turn.text,
      timestamp: turn.timestamp ?? Date.now(),
      interrupted: turn.interrupted,
      streaming: turn.streaming,
    };
    this.turns.push(entry);
    this.emit({ type: 'turns_updated', turns: this.getTurns() });
    return { ...entry };
  }

  public updateTurn(
    id: string,
    patch: Partial<Pick<MultimodalTurn, 'text' | 'interrupted' | 'streaming'>>
  ): MultimodalTurn | null {
    const target = this.turns.find((t) => t.id === id);
    if (!target) return null;
    if (patch.text !== undefined) target.text = patch.text;
    if (patch.interrupted !== undefined) target.interrupted = patch.interrupted;
    if (patch.streaming !== undefined) target.streaming = patch.streaming;
    this.emit({ type: 'turns_updated', turns: this.getTurns() });
    return { ...target };
  }

  /**
   * Called on live microphone energy updates. Triggers immediate barge-in when
   * speech energy exceeds threshold while speaking or running a task outside echo cooldown.
   */
  public onUserSpeechDetected(rmsEnergy: number): boolean {
    if (!Number.isFinite(rmsEnergy) || rmsEnergy < this.bargeInThreshold) {
      return false;
    }

    if (!this.assistantSpeaking && !this.taskActive) {
      return false;
    }

    const now = Date.now();
    if (this.echoCooldownMs > 0) {
      if (this.lastBargeInAt > 0 && now - this.lastBargeInAt < this.echoCooldownMs) {
        return false;
      }
      if (
        !this.assistantSpeaking &&
        this.lastAssistantSpeechEndedAt > 0 &&
        now - this.lastAssistantSpeechEndedAt < this.echoCooldownMs
      ) {
        return false;
      }
    }

    this.triggerBargeIn('voice_speech', { rmsEnergy });
    return true;
  }

  /**
   * Handles typed user input during an active voice turn or running task.
   * Cancels TTS and appends the text turn to the shared timeline without resetting state.
   */
  public onUserTextSubmitted(text: string): MultimodalTurn | null {
    const trimmed = text.trim();
    if (!trimmed) return null;

    if (this.assistantSpeaking || this.taskActive) {
      this.triggerBargeIn('text_interrupt', { text: trimmed });
    }

    const turn = this.appendTurn({
      source: 'text',
      role: 'user',
      text: trimmed,
    });

    safeInvoke(() => this.hooks.onSubmitText?.(trimmed));
    return turn;
  }

  public triggerBargeIn(
    reason: BargeInReason,
    meta?: { rmsEnergy?: number; text?: string }
  ): void {
    const timestamp = Date.now();
    this.lastBargeInAt = timestamp;

    const interruptedTurnId = this.markActiveAssistantTurnInterrupted();

    if (this.assistantSpeaking) {
      this.assistantSpeaking = false;
      this.lastAssistantSpeechEndedAt = timestamp;
    }

    safeInvoke(() => this.hooks.onCancelTts?.());
    safeInvoke(() => this.hooks.onInterruptRealtime?.());
    if (this.taskActive || meta?.text || reason === 'manual') {
      safeInvoke(() =>
        this.hooks.onSteerActiveTask?.({
          reason,
          text: meta?.text,
          timestamp,
        })
      );
    }

    this.emit({
      type: 'barge_in',
      reason,
      timestamp,
      interruptedTurnId,
      rmsEnergy: meta?.rmsEnergy,
      text: meta?.text,
    });
  }

  private markActiveAssistantTurnInterrupted(): string | undefined {
    for (let i = this.turns.length - 1; i >= 0; i--) {
      const turn = this.turns[i];
      if (turn.role === 'assistant') {
        if (turn.streaming || this.assistantSpeaking) {
          turn.interrupted = true;
          turn.streaming = false;
          this.emit({ type: 'turns_updated', turns: this.getTurns() });
          return turn.id;
        }
        break;
      }
    }
    return undefined;
  }

  private emit(event: BargeInEvent): void {
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors
      }
    });
  }
}

export const globalBargeInController = new BargeInController();
