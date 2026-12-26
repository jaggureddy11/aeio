/**
 * Skydive Session State Machine mirror & controller.
 *
 * Syncs with Tauri backend commands (`start_skydive_session`,
 * `pause_skydive_session`, `resume_skydive_session`, `stop_skydive_session`,
 * `set_skydive_options`, `get_session_state`) and listens to
 * `skydive-session-changed` events when running inside Tauri.
 * Falls back to an identical in-memory state machine in browser / Vitest.
 */

import {
  globalPrivacyRetention,
  PrivacyRetentionManager,
  SafetyFlagCategory,
  SafetyFlagSeverity,
} from './privacyRetention';
import { disarmPolicyModeOnPause, SafetyPolicyMode } from './twoTierSafety';

export type SessionMode = 'idle' | 'running' | 'paused' | 'halted';
export type ExecutionMode = 'do' | 'guide';
export type SpeedMode = 'default' | 'fastest';

export interface SkydiveSessionState {
  sessionId: string | null;
  mode: SessionMode;
  executionMode: ExecutionMode;
  speedMode: SpeedMode;
  policyMode: SafetyPolicyMode;
  userOverrideEnabled: boolean;
  stepCount: number;
  startedAtMs: number | null;
  pausedAtMs: number | null;
  pauseReason: string | null;
  haltReason: string | null;
  updatedAtMs: number;
}

export interface SkydiveStartOptions {
  sessionId?: string;
  executionMode?: ExecutionMode;
  speedMode?: SpeedMode;
  policyMode?: SafetyPolicyMode;
  userOverrideEnabled?: boolean;
}

const STORAGE_KEY_POLICY_MODE = 'aeio_skydive_policy_mode';
const STORAGE_KEY_USER_OVERRIDE = 'aeio_skydive_user_override_enabled';

function normalizePolicyMode(value: unknown): SafetyPolicyMode {
  return value === 'reduced' || value === 'unattended' ? value : 'standard';
}

function readStoredPolicyMode(): SafetyPolicyMode {
  try {
    if (typeof localStorage === 'undefined') return 'standard';
    return normalizePolicyMode(localStorage.getItem(STORAGE_KEY_POLICY_MODE));
  } catch {
    return 'standard';
  }
}

function writeStoredPolicyMode(mode: SafetyPolicyMode): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY_POLICY_MODE, mode);
  } catch {
    // Ignore storage errors in restricted or headless environments
  }
}

function readStoredUserOverride(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(STORAGE_KEY_USER_OVERRIDE);
    return raw !== null ? raw === 'true' : true;
  } catch {
    return true;
  }
}

function writeStoredUserOverride(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY_USER_OVERRIDE, String(Boolean(enabled)));
  } catch {
    // Ignore storage errors in restricted or headless environments
  }
}

const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `skydive-${crypto.randomUUID()}`;
  }
  return `skydive-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function createInitialState(): SkydiveSessionState {
  return {
    sessionId: null,
    mode: 'idle',
    executionMode: 'do',
    speedMode: 'default',
    policyMode: readStoredPolicyMode(),
    userOverrideEnabled: readStoredUserOverride(),
    stepCount: 0,
    startedAtMs: null,
    pausedAtMs: null,
    pauseReason: null,
    haltReason: null,
    updatedAtMs: Date.now(),
  };
}

function classifyPauseReason(reason: string): {
  category: SafetyFlagCategory;
  severity: SafetyFlagSeverity;
} | null {
  const lower = reason.toLowerCase();
  if (lower.includes('secure_input') || lower.includes('secure input') || lower.includes('password')) {
    return { category: 'secure_input', severity: 'warning' };
  }
  if (
    lower.includes('user_override') ||
    lower.includes('user override') ||
    lower.includes('user moved') ||
    lower.includes('user input') ||
    lower.includes('override')
  ) {
    return { category: 'user_override', severity: 'info' };
  }
  if (lower.includes('allowance') || lower.includes('limit')) {
    return { category: 'allowance', severity: 'warning' };
  }
  if (lower.includes('kill') || lower.includes('halt')) {
    return { category: 'kill_switch', severity: 'blocked' };
  }
  return null;
}

export class SkydiveSessionController {
  private state: SkydiveSessionState = createInitialState();
  private listeners = new Set<(state: SkydiveSessionState) => void>();
  private unlistenTauri: (() => void) | null = null;
  private listeningStarted = false;
  private readonly privacy: PrivacyRetentionManager;

  constructor(options?: {
    privacy?: PrivacyRetentionManager;
    autoListenTauri?: boolean;
  }) {
    this.privacy = options?.privacy ?? globalPrivacyRetention;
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
      const unlisten = await listen<Partial<SkydiveSessionState>>(
        'skydive-session-changed',
        (event) => {
          this.applyRemoteState(event.payload);
        }
      );
      this.unlistenTauri = unlisten;
    } catch {
      this.listeningStarted = false;
    }
  }

  public dispose(): void {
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

  public getState(): SkydiveSessionState {
    return { ...this.state };
  }

  public subscribe(listener: (state: SkydiveSessionState) => void): () => void {
    this.listeners.add(listener);
    try {
      listener(this.getState());
    } catch (err) {
      console.error('[SkydiveSession] Subscriber error:', err);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async syncFromBackend(): Promise<SkydiveSessionState> {
    if (!isTauri()) {
      return this.getState();
    }
    const remote = await this.invokeSafe<Partial<SkydiveSessionState>>('get_session_state');
    if (remote) {
      this.applyRemoteState(remote);
    }
    return this.getState();
  }

  public async start(options?: SkydiveStartOptions): Promise<SkydiveSessionState> {
    const now = Date.now();
    const policyMode =
      options?.policyMode !== undefined
        ? normalizePolicyMode(options.policyMode)
        : this.state.policyMode;
    const userOverrideEnabled =
      options?.userOverrideEnabled ?? this.state.userOverrideEnabled;

    if (options?.policyMode !== undefined) {
      writeStoredPolicyMode(policyMode);
    }
    if (options?.userOverrideEnabled !== undefined) {
      writeStoredUserOverride(userOverrideEnabled);
    }

    this.state = {
      sessionId: options?.sessionId || generateSessionId(),
      mode: 'running',
      executionMode: options?.executionMode ?? this.state.executionMode,
      speedMode: options?.speedMode ?? this.state.speedMode,
      policyMode,
      userOverrideEnabled,
      stepCount: 0,
      startedAtMs: now,
      pausedAtMs: null,
      pauseReason: null,
      haltReason: null,
      updatedAtMs: now,
    };
    this.notify();

    if (isTauri()) {
      const remote = await this.invokeSafe<Partial<SkydiveSessionState>>('start_skydive_session', {
        executionMode: this.state.executionMode,
        speedMode: this.state.speedMode,
        userOverrideEnabled: this.state.userOverrideEnabled,
      });
      if (remote) {
        this.applyRemoteState(remote);
      }
    }

    return this.getState();
  }

  public async pause(reason: string = 'paused_by_user'): Promise<SkydiveSessionState> {
    if (this.state.mode === 'idle' || this.state.mode === 'halted') {
      return this.getState();
    }

    const now = Date.now();
    const wasPausedWithSameReason =
      this.state.mode === 'paused' && this.state.pauseReason === reason;
    const disarmedPolicyMode = disarmPolicyModeOnPause(this.state.policyMode);
    if (disarmedPolicyMode !== this.state.policyMode) {
      writeStoredPolicyMode(disarmedPolicyMode);
    }

    this.state = {
      ...this.state,
      mode: 'paused',
      policyMode: disarmedPolicyMode,
      pausedAtMs: now,
      pauseReason: reason,
      updatedAtMs: now,
    };
    this.notify();

    if (!wasPausedWithSameReason) {
      this.maybeLogTransition('paused', reason);
    }

    if (isTauri()) {
      const remote = await this.invokeSafe<Partial<SkydiveSessionState>>('pause_skydive_session', {
        reason,
      });
      if (remote) {
        this.applyRemoteState(remote);
      }
    }

    return this.getState();
  }

  public async resume(): Promise<SkydiveSessionState> {
    if (this.state.mode !== 'paused') {
      return this.getState();
    }

    const now = Date.now();
    this.state = {
      ...this.state,
      mode: 'running',
      pausedAtMs: null,
      pauseReason: null,
      updatedAtMs: now,
    };
    this.notify();

    if (isTauri()) {
      const remote = await this.invokeSafe<Partial<SkydiveSessionState>>('resume_skydive_session');
      if (remote) {
        this.applyRemoteState(remote);
      }
    }

    return this.getState();
  }

  public async stop(): Promise<SkydiveSessionState> {
    const now = Date.now();
    this.state = {
      ...this.state,
      mode: 'idle',
      pausedAtMs: null,
      pauseReason: null,
      haltReason: null,
      updatedAtMs: now,
    };
    this.notify();

    if (isTauri()) {
      const remote = await this.invokeSafe<Partial<SkydiveSessionState>>('stop_skydive_session');
      if (remote) {
        this.applyRemoteState(remote);
      }
    }

    return this.getState();
  }

  public async halt(reason: string = 'kill_switch_triggered'): Promise<SkydiveSessionState> {
    const now = Date.now();
    const wasHalted = this.state.mode === 'halted';
    const disarmedPolicyMode = disarmPolicyModeOnPause(this.state.policyMode);
    if (disarmedPolicyMode !== this.state.policyMode) {
      writeStoredPolicyMode(disarmedPolicyMode);
    }

    this.state = {
      ...this.state,
      mode: 'halted',
      policyMode: disarmedPolicyMode,
      pausedAtMs: now,
      haltReason: reason,
      pauseReason: reason,
      updatedAtMs: now,
    };
    this.notify();

    if (!wasHalted) {
      this.maybeLogTransition('halted', reason);
    }

    if (isTauri()) {
      const remote = await this.invokeSafe<Partial<SkydiveSessionState>>('stop_skydive_session', {
        reason,
        halted: true,
      });
      if (remote) {
        this.applyRemoteState(remote);
      }
    }

    return this.getState();
  }

  public async setExecutionMode(executionMode: ExecutionMode): Promise<SkydiveSessionState> {
    this.state = {
      ...this.state,
      executionMode,
      updatedAtMs: Date.now(),
    };
    this.notify();
    await this.pushOptions();
    return this.getState();
  }

  public async setSpeedMode(speedMode: SpeedMode): Promise<SkydiveSessionState> {
    this.state = {
      ...this.state,
      speedMode,
      updatedAtMs: Date.now(),
    };
    this.notify();
    await this.pushOptions();
    return this.getState();
  }

  public async setPolicyMode(mode: SafetyPolicyMode): Promise<SkydiveSessionState> {
    const safeMode = normalizePolicyMode(mode);
    writeStoredPolicyMode(safeMode);
    this.state = {
      ...this.state,
      policyMode: safeMode,
      updatedAtMs: Date.now(),
    };
    this.notify();
    return this.getState();
  }

  public async setUserOverrideEnabled(enabled: boolean): Promise<SkydiveSessionState> {
    const safeEnabled = Boolean(enabled);
    writeStoredUserOverride(safeEnabled);
    this.state = {
      ...this.state,
      userOverrideEnabled: safeEnabled,
      updatedAtMs: Date.now(),
    };
    this.notify();
    await this.pushOptions();
    return this.getState();
  }

  public incrementStep(): SkydiveSessionState {
    this.state = {
      ...this.state,
      stepCount: this.state.stepCount + 1,
      updatedAtMs: Date.now(),
    };
    this.notify();
    return this.getState();
  }

  private async pushOptions(): Promise<void> {
    if (!isTauri()) {
      return;
    }
    const remote = await this.invokeSafe<Partial<SkydiveSessionState>>('set_skydive_options', {
      executionMode: this.state.executionMode,
      speedMode: this.state.speedMode,
      userOverrideEnabled: this.state.userOverrideEnabled,
    });
    if (remote) {
      this.applyRemoteState(remote);
    }
  }

  private applyRemoteState(remote: Partial<SkydiveSessionState> | null | undefined): void {
    if (!remote || typeof remote !== 'object') {
      return;
    }

    const prevMode = this.state.mode;
    const prevReason = this.state.pauseReason;
    const mergedPolicyMode =
      remote.policyMode !== undefined
        ? normalizePolicyMode(remote.policyMode)
        : this.state.policyMode;
    const nextMode = remote.mode ?? this.state.mode;
    const effectivePolicyMode =
      nextMode === 'paused' || nextMode === 'halted'
        ? disarmPolicyModeOnPause(mergedPolicyMode)
        : mergedPolicyMode;

    if (effectivePolicyMode !== this.state.policyMode) {
      writeStoredPolicyMode(effectivePolicyMode);
    }

    this.state = {
      ...this.state,
      ...remote,
      policyMode: effectivePolicyMode,
      updatedAtMs: remote.updatedAtMs ?? Date.now(),
    };

    const nextReason =
      nextMode === 'halted'
        ? this.state.haltReason || this.state.pauseReason || 'kill_switch'
        : this.state.pauseReason || '';

    if (
      (nextMode === 'paused' || nextMode === 'halted') &&
      (nextMode !== prevMode || nextReason !== prevReason) &&
      nextReason
    ) {
      this.maybeLogTransition(nextMode, nextReason);
    }

    this.notify();
  }

  private maybeLogTransition(mode: 'paused' | 'halted', reason: string): void {
    if (mode === 'halted') {
      this.privacy.recordSafetyFlag({
        severity: 'blocked',
        category: 'kill_switch',
        actionSummary: 'Skydive session halted',
        reason,
      });
      return;
    }

    const classified = classifyPauseReason(reason);
    if (classified) {
      this.privacy.recordSafetyFlag({
        severity: classified.severity,
        category: classified.category,
        actionSummary: `Skydive session paused (${classified.category})`,
        reason,
      });
    }
  }

  private notify(): void {
    const snapshot = this.getState();
    this.listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch (err) {
        console.error('[SkydiveSession] Listener error:', err);
      }
    });
  }

  private async invokeSafe<T>(command: string, args?: Record<string, unknown>): Promise<T | null> {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<T>(command, args);
    } catch {
      return null;
    }
  }
}

export const globalSkydiveSession = new SkydiveSessionController();
