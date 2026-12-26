/**
 * Skydive Privacy Retention Policy, Text-Only Safety Flag Log, and Allowance Tracker.
 *
 * Guarantees that safety logs are strictly text-only (no raw image base64 or
 * audio buffers are ever persisted), and provides safe localStorage persistence
 * with full fallback for headless / Node / Vitest runtimes.
 */

export interface PrivacyPolicyConfig {
  ephemeralFrames: boolean;
  ephemeralAudio: boolean;
  persistAuditScreenshots: boolean;
  retainSafetyTextLogs: boolean;
  maxSafetyLogEntries: number;
}

export type SafetyFlagSeverity = 'info' | 'warning' | 'blocked';

export type SafetyFlagCategory =
  | 'policy'
  | 'destructive'
  | 'secure_input'
  | 'user_override'
  | 'allowance'
  | 'kill_switch';

export interface SafetyFlagLogEntry {
  id: string;
  timestamp: number;
  severity: SafetyFlagSeverity;
  category: SafetyFlagCategory;
  appBundleId?: string;
  actionSummary: string;
  screenStateSummary?: string;
  reason: string;
}

export type SafetyFlagLogInput = Omit<SafetyFlagLogEntry, 'id' | 'timestamp'> & {
  id?: string;
  timestamp?: number;
};

export interface AllowanceConfig {
  maxStepsPerSession: number;
  maxDurationMs: number;
  warnAtRatio: number;
}

export type AllowanceState = 'ok' | 'warning' | 'exceeded';

export interface AllowanceStatus {
  stepsUsed: number;
  maxSteps: number;
  elapsedMs: number;
  maxDurationMs: number;
  ratio: number;
  state: AllowanceState;
  message?: string;
}

export interface MaskSensitiveTextResult {
  masked: string;
  redactions: number;
}

export interface CostGuardConfig {
  maxSessionUsd: number;
  warnAtRatio: number;
  localOnlyWhenZero: boolean;
}

export type CostGuardState = 'ok' | 'warning' | 'exceeded' | 'local_only_blocked';

export interface CostGuardStatus {
  spentUsd: number;
  maxSessionUsd: number;
  ratio: number;
  localOnly: boolean;
  state: CostGuardState;
  message?: string;
}

export const DEFAULT_COST_GUARD_CONFIG: CostGuardConfig = {
  maxSessionUsd: 1.0,
  warnAtRatio: 0.8,
  localOnlyWhenZero: true,
};

export const DEFAULT_PRIVACY_POLICY: PrivacyPolicyConfig = {
  ephemeralFrames: true,
  ephemeralAudio: true,
  persistAuditScreenshots: false,
  retainSafetyTextLogs: true,
  maxSafetyLogEntries: 200,
};

export const DEFAULT_ALLOWANCE_CONFIG: AllowanceConfig = {
  maxStepsPerSession: 30,
  maxDurationMs: 600_000,
  warnAtRatio: 0.8,
};

const STORAGE_KEY_POLICY = 'aeio_skydive_privacy_policy';
const STORAGE_KEY_LOG = 'aeio_skydive_safety_flag_log';
const STORAGE_KEY_COST_GUARD = 'aeio_skydive_cost_guard_config';
const MAX_TEXT_FIELD_LEN = 500;

const DATA_URI_PATTERN = /data:(?:image|audio|video)\/[a-z0-9.+-]+;base64,[a-z0-9+/=_-]+/gi;

function sanitizeTextOnly(value: string | undefined, maxLen: number = MAX_TEXT_FIELD_LEN): string {
  if (!value) return '';
  const stripped = String(value).replace(DATA_URI_PATTERN, '[redacted-media-payload]');
  return stripped.length > maxLen ? `${stripped.slice(0, maxLen)}…` : stripped;
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sf-${crypto.randomUUID()}`;
  }
  return `sf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or Node environment errors
  }
}

function removeStorage(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    // Ignore errors
  }
}

export class PrivacyRetentionManager {
  private policy: PrivacyPolicyConfig;
  private log: SafetyFlagLogEntry[];
  private listeners = new Set<() => void>();

  constructor() {
    this.policy = this.loadPolicy();
    this.log = this.loadLog();
  }

  public getPolicy(): PrivacyPolicyConfig {
    return { ...this.policy };
  }

  public updatePolicy(patch: Partial<PrivacyPolicyConfig>): PrivacyPolicyConfig {
    const maxEntries =
      typeof patch.maxSafetyLogEntries === 'number' && Number.isFinite(patch.maxSafetyLogEntries)
        ? Math.max(1, Math.floor(patch.maxSafetyLogEntries))
        : this.policy.maxSafetyLogEntries;

    this.policy = {
      ...this.policy,
      ...patch,
      maxSafetyLogEntries: maxEntries,
    };

    if (!this.policy.retainSafetyTextLogs) {
      this.log = [];
      removeStorage(STORAGE_KEY_LOG);
    } else if (this.log.length > this.policy.maxSafetyLogEntries) {
      this.log = this.log.slice(0, this.policy.maxSafetyLogEntries);
      this.persistLog();
    }

    writeStorage(STORAGE_KEY_POLICY, JSON.stringify(this.policy));
    this.notify();
    return this.getPolicy();
  }

  public recordSafetyFlag(input: SafetyFlagLogInput): SafetyFlagLogEntry | null {
    if (!this.policy.retainSafetyTextLogs) {
      return null;
    }

    const entry: SafetyFlagLogEntry = {
      id: input.id || generateId(),
      timestamp: typeof input.timestamp === 'number' ? input.timestamp : Date.now(),
      severity: input.severity,
      category: input.category,
      appBundleId: input.appBundleId ? sanitizeTextOnly(input.appBundleId, 160) : undefined,
      actionSummary: sanitizeTextOnly(input.actionSummary),
      screenStateSummary: input.screenStateSummary
        ? sanitizeTextOnly(input.screenStateSummary)
        : undefined,
      reason: sanitizeTextOnly(input.reason),
    };

    this.log.unshift(entry);
    if (this.log.length > this.policy.maxSafetyLogEntries) {
      this.log.length = this.policy.maxSafetyLogEntries;
    }

    this.persistLog();
    this.notify();
    return { ...entry };
  }

  public getSafetyLog(): SafetyFlagLogEntry[] {
    return this.log.map((entry) => ({ ...entry }));
  }

  public clearSafetyLog(): void {
    this.log = [];
    removeStorage(STORAGE_KEY_LOG);
    this.notify();
  }

  public exportSafetyLogJson(): string {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        policy: this.getPolicy(),
        entryCount: this.log.length,
        entries: this.getSafetyLog(),
      },
      null,
      2
    );
  }

  public subscribe(listener: () => void): () => void {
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
        console.error('[PrivacyRetention] Listener error:', err);
      }
    });
  }

  private loadPolicy(): PrivacyPolicyConfig {
    const raw = readStorage(STORAGE_KEY_POLICY);
    if (!raw) {
      return { ...DEFAULT_PRIVACY_POLICY };
    }
    try {
      const parsed = JSON.parse(raw) as Partial<PrivacyPolicyConfig>;
      return {
        ephemeralFrames:
          typeof parsed.ephemeralFrames === 'boolean'
            ? parsed.ephemeralFrames
            : DEFAULT_PRIVACY_POLICY.ephemeralFrames,
        ephemeralAudio:
          typeof parsed.ephemeralAudio === 'boolean'
            ? parsed.ephemeralAudio
            : DEFAULT_PRIVACY_POLICY.ephemeralAudio,
        persistAuditScreenshots:
          typeof parsed.persistAuditScreenshots === 'boolean'
            ? parsed.persistAuditScreenshots
            : DEFAULT_PRIVACY_POLICY.persistAuditScreenshots,
        retainSafetyTextLogs:
          typeof parsed.retainSafetyTextLogs === 'boolean'
            ? parsed.retainSafetyTextLogs
            : DEFAULT_PRIVACY_POLICY.retainSafetyTextLogs,
        maxSafetyLogEntries:
          typeof parsed.maxSafetyLogEntries === 'number' && parsed.maxSafetyLogEntries >= 1
            ? Math.floor(parsed.maxSafetyLogEntries)
            : DEFAULT_PRIVACY_POLICY.maxSafetyLogEntries,
      };
    } catch {
      return { ...DEFAULT_PRIVACY_POLICY };
    }
  }

  private loadLog(): SafetyFlagLogEntry[] {
    const raw = readStorage(STORAGE_KEY_LOG);
    if (!raw) {
      return [];
    }
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((e) => e && typeof e === 'object' && typeof e.actionSummary === 'string')
        .slice(0, this.policy.maxSafetyLogEntries)
        .map((e) => ({
          id: typeof e.id === 'string' ? e.id : generateId(),
          timestamp: typeof e.timestamp === 'number' ? e.timestamp : Date.now(),
          severity:
            e.severity === 'info' || e.severity === 'warning' || e.severity === 'blocked'
              ? e.severity
              : 'info',
          category: e.category || 'policy',
          appBundleId: e.appBundleId ? sanitizeTextOnly(e.appBundleId, 160) : undefined,
          actionSummary: sanitizeTextOnly(e.actionSummary),
          screenStateSummary: e.screenStateSummary
            ? sanitizeTextOnly(e.screenStateSummary)
            : undefined,
          reason: sanitizeTextOnly(e.reason || ''),
        }));
    } catch {
      return [];
    }
  }

  private persistLog(): void {
    writeStorage(STORAGE_KEY_LOG, JSON.stringify(this.log));
  }
}

export class AllowanceTracker {
  private config: AllowanceConfig;
  private stepsUsed = 0;
  private startedAtMs: number | null = null;
  private readonly nowFn: () => number;

  constructor(config?: Partial<AllowanceConfig>, nowFn: () => number = () => Date.now()) {
    this.config = {
      ...DEFAULT_ALLOWANCE_CONFIG,
      ...config,
    };
    this.nowFn = nowFn;
  }

  public start(): void {
    if (this.startedAtMs === null) {
      this.startedAtMs = this.nowFn();
    }
  }

  public recordStep(): AllowanceStatus {
    if (this.startedAtMs === null) {
      this.startedAtMs = this.nowFn();
    }
    this.stepsUsed += 1;
    return this.getStatus();
  }

  public reset(): void {
    this.stepsUsed = 0;
    this.startedAtMs = null;
  }

  public updateConfig(patch: Partial<AllowanceConfig>): AllowanceConfig {
    this.config = {
      maxStepsPerSession:
        typeof patch.maxStepsPerSession === 'number' && patch.maxStepsPerSession > 0
          ? Math.floor(patch.maxStepsPerSession)
          : this.config.maxStepsPerSession,
      maxDurationMs:
        typeof patch.maxDurationMs === 'number' && patch.maxDurationMs > 0
          ? Math.floor(patch.maxDurationMs)
          : this.config.maxDurationMs,
      warnAtRatio:
        typeof patch.warnAtRatio === 'number' && patch.warnAtRatio > 0 && patch.warnAtRatio <= 1
          ? patch.warnAtRatio
          : this.config.warnAtRatio,
    };
    return this.getConfig();
  }

  public getConfig(): AllowanceConfig {
    return { ...this.config };
  }

  public getStatus(): AllowanceStatus {
    const elapsedMs = this.startedAtMs !== null ? Math.max(0, this.nowFn() - this.startedAtMs) : 0;
    const stepRatio = this.stepsUsed / Math.max(1, this.config.maxStepsPerSession);
    const timeRatio = elapsedMs / Math.max(1, this.config.maxDurationMs);
    const ratio = Math.max(stepRatio, timeRatio);

    let state: AllowanceState = 'ok';
    let message: string | undefined;

    if (stepRatio >= 1 && timeRatio >= 1) {
      state = 'exceeded';
      message = `Session allowance reached (${this.stepsUsed}/${this.config.maxStepsPerSession} steps, ${Math.round(elapsedMs / 1000)}s/${Math.round(this.config.maxDurationMs / 1000)}s).`;
    } else if (stepRatio >= 1) {
      state = 'exceeded';
      message = `Step allowance reached (${this.stepsUsed}/${this.config.maxStepsPerSession} steps).`;
    } else if (timeRatio >= 1) {
      state = 'exceeded';
      message = `Time allowance reached (${Math.round(elapsedMs / 1000)}s/${Math.round(this.config.maxDurationMs / 1000)}s).`;
    } else if (ratio >= this.config.warnAtRatio) {
      state = 'warning';
      message = `Approaching session allowance (${this.stepsUsed}/${this.config.maxStepsPerSession} steps, ${Math.round(ratio * 100)}%).`;
    }

    return {
      stepsUsed: this.stepsUsed,
      maxSteps: this.config.maxStepsPerSession,
      elapsedMs,
      maxDurationMs: this.config.maxDurationMs,
      ratio,
      state,
      message,
    };
  }
}

export const globalPrivacyRetention = new PrivacyRetentionManager();

const API_KEY_PATTERN =
  /\b(?:[Bb][Ee][Aa][Rr][Ee][Rr]\s+[A-Za-z0-9._~+/=-]{8,}|sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{8,}|hf_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}(?![0-9A-Z])|ghp_[A-Za-z0-9]{10,}|xox[baprs]-[A-Za-z0-9-]{8,})/g;

const INLINE_SECRET_PATTERN =
  /\b((?:password|passwd|pwd|client_secret|secret|api[-_]?key|access_token|auth_token|token)(?:"|')?\s*[:=]\s*)(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"',;)}\]]+))/gi;

const SSN_PATTERN = /\b\d{3}-\d{2}-\d{4}\b/g;

const CARD_CANDIDATE_PATTERN = /\b\d(?:[ -]?\d){12,18}\b/g;

function passesLuhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    const code = digits.charCodeAt(i) - 48;
    if (code < 0 || code > 9) return false;
    let digit = code;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum > 0 && sum % 10 === 0;
}

/**
 * Redacts sensitive values BEFORE any prompt, summary, or log leaves the machine.
 * Runs in linear time using bounded, non-backtracking patterns:
 * - API keys / Bearer tokens -> `[REDACTED_KEY]`
 * - Inline password/secret assignments -> preserves label, masks value `[REDACTED_SECRET]`
 * - US SSN-like patterns -> `[REDACTED_SSN]`
 * - Luhn-valid payment card numbers (13–19 digits) -> `[REDACTED_CARD]`
 */
export function maskSensitiveText(text: string): MaskSensitiveTextResult {
  if (!text || typeof text !== 'string') {
    return { masked: '', redactions: 0 };
  }

  let redactions = 0;
  let masked = text;

  // 1. API keys & Bearer tokens first so `token: Bearer <jwt>` never leaks the token body.
  masked = masked.replace(API_KEY_PATTERN, () => {
    redactions += 1;
    return '[REDACTED_KEY]';
  });

  // 2. Inline secret assignments (keep label, mask value unless already redacted).
  masked = masked.replace(
    INLINE_SECRET_PATTERN,
    (match, prefix: string, dqVal?: string, sqVal?: string, bareVal?: string) => {
      const val = dqVal ?? sqVal ?? bareVal ?? '';
      if (!val || val.startsWith('[REDACTED_')) {
        return match;
      }
      redactions += 1;
      return `${prefix}[REDACTED_SECRET]`;
    }
  );

  // 3. US SSN-like patterns.
  masked = masked.replace(SSN_PATTERN, () => {
    redactions += 1;
    return '[REDACTED_SSN]';
  });

  // 4. Luhn-valid payment card numbers (13–19 digits with optional spaces/dashes).
  masked = masked.replace(CARD_CANDIDATE_PATTERN, (match) => {
    const digits = match.replace(/[ -]/g, '');
    if (passesLuhn(digits)) {
      redactions += 1;
      return '[REDACTED_CARD]';
    }
    return match;
  });

  return { masked, redactions };
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

const FLOAT_EPSILON = 1e-9;

/**
 * DeskDive-inspired session cost cap guard.
 * Setting `maxSessionUsd = 0` (with `localOnlyWhenZero: true`) enables strict
 * local-only Ollama mode matching DeskDive's `max_session_micro_usd = 0`.
 */
export class CostGuard {
  private config: CostGuardConfig;
  private spentUsd = 0;
  private listeners = new Set<() => void>();

  constructor(config?: Partial<CostGuardConfig>) {
    const stored = this.loadConfig();
    this.config = {
      maxSessionUsd:
        typeof config?.maxSessionUsd === 'number' && Number.isFinite(config.maxSessionUsd)
          ? Math.max(0, config.maxSessionUsd)
          : stored.maxSessionUsd,
      warnAtRatio:
        typeof config?.warnAtRatio === 'number' &&
        Number.isFinite(config.warnAtRatio) &&
        config.warnAtRatio > 0 &&
        config.warnAtRatio <= 1
          ? config.warnAtRatio
          : stored.warnAtRatio,
      localOnlyWhenZero:
        typeof config?.localOnlyWhenZero === 'boolean'
          ? config.localOnlyWhenZero
          : stored.localOnlyWhenZero,
    };
  }

  public subscribe(listener: () => void): () => void {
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
        console.error('[CostGuard] Listener error:', err);
      }
    });
  }

  private loadConfig(): CostGuardConfig {
    const raw = readStorage(STORAGE_KEY_COST_GUARD);
    if (!raw) {
      return { ...DEFAULT_COST_GUARD_CONFIG };
    }
    try {
      const parsed = JSON.parse(raw) as Partial<CostGuardConfig>;
      return {
        maxSessionUsd:
          typeof parsed.maxSessionUsd === 'number' && Number.isFinite(parsed.maxSessionUsd)
            ? Math.max(0, parsed.maxSessionUsd)
            : DEFAULT_COST_GUARD_CONFIG.maxSessionUsd,
        warnAtRatio:
          typeof parsed.warnAtRatio === 'number' &&
          Number.isFinite(parsed.warnAtRatio) &&
          parsed.warnAtRatio > 0 &&
          parsed.warnAtRatio <= 1
            ? parsed.warnAtRatio
            : DEFAULT_COST_GUARD_CONFIG.warnAtRatio,
        localOnlyWhenZero:
          typeof parsed.localOnlyWhenZero === 'boolean'
            ? parsed.localOnlyWhenZero
            : DEFAULT_COST_GUARD_CONFIG.localOnlyWhenZero,
      };
    } catch {
      return { ...DEFAULT_COST_GUARD_CONFIG };
    }
  }

  private persistConfig(): void {
    writeStorage(STORAGE_KEY_COST_GUARD, JSON.stringify(this.config));
  }

  public setMaxSessionUsd(usd: number): CostGuardStatus {
    if (typeof usd === 'number' && Number.isFinite(usd)) {
      this.config.maxSessionUsd = Math.max(0, usd);
      this.persistConfig();
      this.notify();
    }
    return this.getStatus();
  }

  public recordSpend(usd: number): CostGuardStatus {
    if (typeof usd === 'number' && Number.isFinite(usd) && usd > 0) {
      this.spentUsd = roundUsd(this.spentUsd + usd);
      this.notify();
    }
    return this.getStatus();
  }

  public checkCanCallCloud(estimatedUsd: number = 0): CostGuardStatus {
    const localOnly = this.config.localOnlyWhenZero && this.config.maxSessionUsd === 0;
    if (localOnly) {
      return {
        spentUsd: this.spentUsd,
        maxSessionUsd: 0,
        ratio: this.spentUsd > 0 ? 1 : 0,
        localOnly: true,
        state: 'local_only_blocked',
        message: 'Strict local-only mode enabled (maxSessionUsd = 0); cloud API calls are blocked.',
      };
    }

    if (this.config.maxSessionUsd === 0) {
      return {
        spentUsd: this.spentUsd,
        maxSessionUsd: 0,
        ratio: 0,
        localOnly: false,
        state: 'ok',
      };
    }

    const estimate =
      typeof estimatedUsd === 'number' && Number.isFinite(estimatedUsd) && estimatedUsd > 0
        ? estimatedUsd
        : 0;
    const projected = this.spentUsd + estimate;
    const ratio = projected / this.config.maxSessionUsd;

    if (
      this.spentUsd >= this.config.maxSessionUsd - FLOAT_EPSILON ||
      (estimate > 0 && projected > this.config.maxSessionUsd + FLOAT_EPSILON)
    ) {
      return {
        spentUsd: this.spentUsd,
        maxSessionUsd: this.config.maxSessionUsd,
        ratio,
        localOnly: false,
        state: 'exceeded',
        message:
          estimate > 0
            ? `Session cost cap would be exceeded ($${this.spentUsd.toFixed(4)} spent + $${estimate.toFixed(4)} est. > $${this.config.maxSessionUsd.toFixed(4)} cap).`
            : `Session cost cap reached ($${this.spentUsd.toFixed(4)} / $${this.config.maxSessionUsd.toFixed(4)}).`,
      };
    }

    if (ratio >= this.config.warnAtRatio - FLOAT_EPSILON) {
      return {
        spentUsd: this.spentUsd,
        maxSessionUsd: this.config.maxSessionUsd,
        ratio,
        localOnly: false,
        state: 'warning',
        message: `Approaching session cost cap ($${projected.toFixed(4)} / $${this.config.maxSessionUsd.toFixed(4)}, ${Math.round(ratio * 100)}%).`,
      };
    }

    return {
      spentUsd: this.spentUsd,
      maxSessionUsd: this.config.maxSessionUsd,
      ratio,
      localOnly: false,
      state: 'ok',
    };
  }

  public getStatus(): CostGuardStatus {
    return this.checkCanCallCloud(0);
  }

  public reset(): void {
    this.spentUsd = 0;
    this.notify();
  }

  public getConfig(): CostGuardConfig {
    return { ...this.config };
  }
}

export const globalCostGuard = new CostGuard();
