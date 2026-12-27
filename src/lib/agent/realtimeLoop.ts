/**
 * Skydive Real-Time Computer-Use Agent Loop.
 *
 * Features:
 * - Speed modes: `default` (settleMs: 180, maxSteps: 30) and `fastest` (settleMs: 40, maxSteps: 60)
 * - Execution modes:
 *   - `do`: executes actions, moves virtual cursor, emits click ripples
 *   - `guide`: NEVER executes OS input; emits circle/highlight/arrow/guide_step annotations
 * - Overlapping observation + action: speculatively captures frame N+1 while step N runs/settles
 * - Mid-task steering (`steer()`): injects redirection without resetting stepCount or history
 * - Pause / Resume / Cancel / Kill-Switch / Allowance checks before every step and action commit
 * - Approval gate integration for non-guide destructive/high-risk steps
 */

import { AnnotationStore, globalAnnotationStore } from '../safety/annotations';
import { requireActionApproval } from '../safety/approvalGate';
import { globalDispatchTracker } from '../safety/dispatchTracker';
import { isHaltActive } from '../safety/killSwitch';
import {
  AllowanceConfig,
  AllowanceStatus,
  AllowanceTracker,
  globalPrivacyRetention,
  PrivacyRetentionManager,
  SafetyFlagCategory,
} from '../safety/privacyRetention';
import {
  ExecutionMode,
  globalSkydiveSession,
  SkydiveSessionController,
  SpeedMode,
} from '../safety/skydiveSession';
import {
  evaluateTwoTierSafety,
  MandatoryPauseCategory,
  SafetyCheckInput,
  Tier1Result,
  Tier2Result,
  wrapUntrustedScreenContext,
} from '../safety/twoTierSafety';
import { ActionIntent, RiskLevel } from '../types/actionIntent';
import { getAccessibilityTree, isTauri, performAccessibilityAction, parseElementIndex } from '../ipc';
import { scaledImageToLogicalPoint } from '../safety/displayCoords';
import { orchestrateChat, ProviderMessage } from '../providers';
import { globalLiveScreenStream } from '../vision/liveScreenStream';
import { isDestructiveCommandClient, isGuiActionDestructive, normalizeToolName } from './plan';
import { executeAgentTool, getAvailableAgentTools } from './toolRegistry';

export const SPEED_PRESETS: Record<SpeedMode, { settleMs: number; maxSteps: number }> = {
  default: { settleMs: 180, maxSteps: 30 },
  fastest: { settleMs: 40, maxSteps: 60 },
};

export interface SkydiveFrame {
  timestamp: number;
  width?: number;
  height?: number;
  logicalWidth?: number;
  logicalHeight?: number;
  originX?: number;
  originY?: number;
  scaleFactor?: number;
  modelImageWidth?: number;
  modelImageHeight?: number;
  hash?: string;
  /** Optional ephemeral frame payload (never written to text safety logs). */
  base64?: string;
  summary?: string;
  untrustedScreenText?: string;
  appBundleId?: string;
}

export interface SkydiveDecision {
  thought: string;
  tool: string;
  args: Record<string, any>;
  /** Optional target coordinate for virtual cursor / guide annotations. */
  targetX?: number;
  targetY?: number;
  /** Optional bounding box [x, y, width, height] for highlight annotations. */
  boundingBox?: [number, number, number, number];
  /** Optional origin coordinate for drag/arrow annotations. */
  fromX?: number;
  fromY?: number;
  /** Optional explicit risk level override. */
  riskLevel?: RiskLevel;
  /** Optional human-readable guide instruction for `guide` mode. */
  guideInstruction?: string;
  /** True when the goal is complete. */
  done?: boolean;
  summary?: string;
}

export interface SkydiveStepRecord {
  stepNumber: number;
  thought: string;
  tool: string;
  args: Record<string, any>;
  executionMode: ExecutionMode;
  result?: any;
  error?: string;
  guidedOnly?: boolean;
  skippedReason?: string;
  steeringConsumed?: string[];
  timestamp: number;
}

export type SkydiveLoopStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'waiting_for_approval'
  | 'completed'
  | 'halted'
  | 'cancelled'
  | 'failed';

export interface SkydiveSnapshot {
  goal: string;
  status: SkydiveLoopStatus;
  executionMode: ExecutionMode;
  speedMode: SpeedMode;
  stepCount: number;
  maxSteps: number;
  history: SkydiveStepRecord[];
  pendingSteering: string[];
  allowance: AllowanceStatus;
  pauseReason: string | null;
  finalSummary: string | null;
  error: string | null;
  lastActionLatencyMs: number | null;
  avgActionLatencyMs: number;
  actionsPerMinute: number;
  tier1Checks: number;
  tier2Escalations: number;
  injectionWarnings: number;
  updatedAtMs: number;
}

export interface SkydiveStepContext {
  goal: string;
  stepNumber: number;
  maxSteps: number;
  executionMode: ExecutionMode;
  speedMode: SpeedMode;
  history: SkydiveStepRecord[];
  frame: SkydiveFrame | null;
  steeringMessages: string[];
  signal: AbortSignal;
}

export type SkydiveLoopEvent =
  | { type: 'started'; goal: string; executionMode: ExecutionMode; speedMode: SpeedMode }
  | { type: 'step_start'; stepNumber: number; decision: SkydiveDecision }
  | { type: 'step_complete'; record: SkydiveStepRecord }
  | { type: 'guide_annotation'; stepNumber: number; decision: SkydiveDecision }
  | { type: 'steering_queued'; instruction: string }
  | { type: 'paused'; reason: string }
  | { type: 'resumed' }
  | { type: 'allowance_warning'; status: AllowanceStatus }
  | { type: 'allowance_exceeded'; status: AllowanceStatus }
  | { type: 'approval_denied'; stepNumber: number; tool: string; reason: string }
  | { type: 'halted'; reason: string }
  | { type: 'cancelled' }
  | { type: 'completed'; summary: string }
  | { type: 'failed'; error: string };

export interface SkydiveRunOptions {
  executionMode?: ExecutionMode;
  speedMode?: SpeedMode;
  maxSteps?: number;
  settleMs?: number;
  /** Maximum age in ms for an observed frame before OS action dispatch is refused (default: 3000). */
  maxFrameAgeMs?: number;
  allowanceConfig?: Partial<AllowanceConfig>;
  decideNextStep?: (ctx: SkydiveStepContext) => Promise<SkydiveDecision>;
  captureFrame?: (signal: AbortSignal) => Promise<SkydiveFrame | null>;
  executeAction?: (
    action: SkydiveDecision,
    ctx: { stepNumber: number; signal: AbortSignal }
  ) => Promise<any>;
  approveAction?: (
    action: SkydiveDecision,
    riskLevel: RiskLevel
  ) => Promise<{ approved: boolean; reason?: string }>;
  tier2Reviewer?: (
    input: SafetyCheckInput,
    tier1: Tier1Result
  ) => Promise<Tier2Result>;
  /** Optional custom region-diff scorer (0..1) for verifying pixel change near the target. */
  regionDiffFn?: (
    beforeFrame: SkydiveFrame,
    afterFrame: SkydiveFrame,
    region: { x: number; y: number; width: number; height: number }
  ) => Promise<number | null>;
  onEvent?: (event: SkydiveLoopEvent) => void;
  session?: SkydiveSessionController;
  annotations?: AnnotationStore;
  privacy?: PrivacyRetentionManager;
}

function nowHighResMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function mapPauseCategoryToFlag(category?: MandatoryPauseCategory): SafetyFlagCategory {
  if (category === 'deletion') return 'destructive';
  if (category === 'credential') return 'secure_input';
  return 'policy';
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      resolve();
    };

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isOsInputTool(tool: string): boolean {
  const clean = normalizeToolName(tool);
  return (
    clean === 'gui_click' ||
    clean === 'gui_move' ||
    clean === 'mouse_move' ||
    clean === 'gui_type' ||
    clean === 'gui_key_combo' ||
    clean === 'gui_scroll' ||
    clean === 'gui_drag' ||
    clean === 'gui_action' ||
    clean === 'ax_press' ||
    clean === 'perform_accessibility_action' ||
    clean === 'execute_computer_action' ||
    clean === 'computer_action' ||
    clean === 'ui_command' ||
    clean === 'simulate_key_press' ||
    clean === 'simulate_scroll' ||
    clean === 'inject_text'
  );
}

async function compressFrameForModel(
  rawBase64: string,
  width?: number,
  height?: number,
  maxWidth = 1280,
  quality = 0.72
): Promise<{ base64: string; imageWidth: number; imageHeight: number }> {
  const srcWidth = width && width > 0 ? width : 1280;
  const srcHeight = height && height > 0 ? height : 720;
  const dataUrl = rawBase64.startsWith('data:')
    ? rawBase64
    : `data:image/png;base64,${rawBase64}`;

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { base64: dataUrl, imageWidth: srcWidth, imageHeight: srcHeight };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const iw = img.naturalWidth || srcWidth;
      const ih = img.naturalHeight || srcHeight;
      const scale = iw > maxWidth ? maxWidth / iw : 1;
      const outW = Math.max(1, Math.round(iw * scale));
      const outH = Math.max(1, Math.round(ih * scale));
      try {
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ base64: dataUrl, imageWidth: iw, imageHeight: ih });
          return;
        }
        ctx.drawImage(img, 0, 0, outW, outH);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve({ base64: compressed, imageWidth: outW, imageHeight: outH });
      } catch {
        resolve({ base64: dataUrl, imageWidth: iw, imageHeight: ih });
      }
    };
    img.onerror = () => {
      resolve({ base64: dataUrl, imageWidth: srcWidth, imageHeight: srcHeight });
    };
    img.src = dataUrl;
  });
}

async function defaultCaptureFrame(): Promise<SkydiveFrame | null> {
  const latest = globalLiveScreenStream.getLatestFrame();
  let axSummary = '';
  let axAppBundleId: string | undefined;

  if (isTauri()) {
    try {
      const snapshot = await getAccessibilityTree(6, 80);
      if (snapshot && Array.isArray(snapshot.elements) && snapshot.elements.length > 0) {
        axAppBundleId = snapshot.bundle_id || undefined;
        const lines = snapshot.elements.slice(0, 60).map((el) => {
          const label = el.title || el.description || el.value || '';
          const trimmed = label.length > 60 ? `${label.slice(0, 57)}...` : label;
          return `[${el.index}] ${el.role}${trimmed ? ` "${trimmed}"` : ''} @(${Math.round(el.x)},${Math.round(el.y)})`;
        });
        axSummary = `App: ${snapshot.app_name || 'Unknown'}${snapshot.bundle_id ? ` (${snapshot.bundle_id})` : ''}\n${lines.join('\n')}`;
      }
    } catch {
      // Accessibility tree unavailable in non-native or unmocked test runtimes
    }
  }

  if (!latest && !axSummary) {
    return null;
  }

  return {
    timestamp: latest?.timestamp ?? Date.now(),
    width: latest?.width,
    height: latest?.height,
    hash: latest?.signature,
    base64: latest?.base64,
    summary: axSummary || (latest ? `Live frame #${latest.sequence}` : undefined),
    untrustedScreenText: axSummary || undefined,
    appBundleId: axAppBundleId,
  };
}

function extractCoordinates(decision: SkydiveDecision): {
  x?: number;
  y?: number;
  fromX?: number;
  fromY?: number;
  boundingBox?: [number, number, number, number];
} {
  const args = decision.args || {};
  const x =
    typeof decision.targetX === 'number'
      ? decision.targetX
      : typeof args.x === 'number'
      ? args.x
      : typeof args.endX === 'number'
      ? args.endX
      : undefined;
  const y =
    typeof decision.targetY === 'number'
      ? decision.targetY
      : typeof args.y === 'number'
      ? args.y
      : typeof args.endY === 'number'
      ? args.endY
      : undefined;
  const fromX =
    typeof decision.fromX === 'number'
      ? decision.fromX
      : typeof args.startX === 'number'
      ? args.startX
      : undefined;
  const fromY =
    typeof decision.fromY === 'number'
      ? decision.fromY
      : typeof args.startY === 'number'
      ? args.startY
      : undefined;
  return {
    x,
    y,
    fromX,
    fromY,
    boundingBox: decision.boundingBox,
  };
}

export interface ActionEffectVerification {
  status: 'verified' | 'uncertain';
  reason: string;
  method?: 'ax_state' | 'region_diff';
}

interface ParsedAxLine {
  index?: number;
  role: string;
  label: string;
  x?: number;
  y?: number;
  raw: string;
}

function parseAxSummaryLines(text?: string): ParsedAxLine[] {
  if (!text) return [];
  const results: ParsedAxLine[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    // Matches compact AX lines like: [0] AXButton "Save" @(412,240)
    const m = /^\[(\d+)\]\s+(\S+)(?:\s+"([^"]*)")?(?:.*?@\((-?\d+),\s*(-?\d+))?/.exec(line);
    if (!m) continue;
    results.push({
      index: Number(m[1]),
      role: m[2],
      label: m[3] ?? '',
      x: m[4] !== undefined ? Number(m[4]) : undefined,
      y: m[5] !== undefined ? Number(m[5]) : undefined,
      raw: line,
    });
  }
  return results;
}

function findMatchingAxLine(
  lines: ParsedAxLine[],
  elementIndex?: number,
  targetX?: number,
  targetY?: number,
  tolerancePx = 80
): ParsedAxLine | undefined {
  if (typeof elementIndex === 'number' && Number.isInteger(elementIndex)) {
    const byIndex = lines.find((l) => l.index === elementIndex);
    if (byIndex) return byIndex;
  }
  if (typeof targetX === 'number' && typeof targetY === 'number') {
    let best: { line: ParsedAxLine; dist: number } | undefined;
    for (const line of lines) {
      if (typeof line.x !== 'number' || typeof line.y !== 'number') continue;
      const dist = Math.hypot(line.x - targetX, line.y - targetY);
      if (dist <= tolerancePx && (!best || dist < best.dist)) {
        best = { line, dist };
      }
    }
    return best?.line;
  }
  return undefined;
}

function resolveTargetRegion(
  decision: SkydiveDecision,
  frame?: SkydiveFrame | null
): { x: number; y: number; width: number; height: number } | null {
  const coords = extractCoordinates(decision);
  if (coords.boundingBox) {
    const [bx, by, bw, bh] = coords.boundingBox;
    if (bw > 0 && bh > 0) {
      return { x: bx, y: by, width: bw, height: bh };
    }
  }
  if (typeof coords.x === 'number' && typeof coords.y === 'number') {
    const radius = 64;
    const ox = frame?.originX ?? 0;
    const oy = frame?.originY ?? 0;
    const scale = frame?.scaleFactor && frame.scaleFactor > 0 ? frame.scaleFactor : 1;
    const px = (coords.x - ox) * scale;
    const py = (coords.y - oy) * scale;
    return {
      x: Math.max(0, Math.round(px - radius * scale)),
      y: Math.max(0, Math.round(py - radius * scale)),
      width: Math.max(16, Math.round(radius * 2 * scale)),
      height: Math.max(16, Math.round(radius * 2 * scale)),
    };
  }
  return null;
}

async function computeCanvasRegionDiff(
  beforeBase64: string,
  afterBase64: string,
  region: { x: number; y: number; width: number; height: number }
): Promise<number | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }
  const loadImg = (src: string) =>
    new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src.startsWith('data:') ? src : `data:image/png;base64,${src}`;
    });

  const [imgA, imgB] = await Promise.all([loadImg(beforeBase64), loadImg(afterBase64)]);
  if (!imgA || !imgB) return null;

  const w = Math.max(1, Math.min(Math.round(region.width), imgA.naturalWidth, imgB.naturalWidth));
  const h = Math.max(1, Math.min(Math.round(region.height), imgA.naturalHeight, imgB.naturalHeight));
  const x = Math.max(0, Math.min(Math.round(region.x), imgA.naturalWidth - w));
  const y = Math.max(0, Math.min(Math.round(region.y), imgA.naturalHeight - h));

  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(imgA, x, y, w, h, 0, 0, w, h);
    const dataA = ctx.getImageData(0, 0, w, h).data;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(imgB, x, y, w, h, 0, 0, w, h);
    const dataB = ctx.getImageData(0, 0, w, h).data;

    let diffSum = 0;
    const pixels = w * h;
    for (let i = 0; i < dataA.length; i += 4) {
      diffSum +=
        Math.abs(dataA[i] - dataB[i]) +
        Math.abs(dataA[i + 1] - dataB[i + 1]) +
        Math.abs(dataA[i + 2] - dataB[i + 2]);
    }
    return diffSum / (pixels * 3 * 255);
  } catch {
    return null;
  }
}

/**
 * Verifies that an OS action produced an observable effect NEAR THE TARGET
 * (AX element state change or cropped pixel region diff around the target).
 * Unrelated global screen changes (e.g. clocks or notifications) return `uncertain`.
 */
export async function verifyExpectedActionEffect(
  decision: SkydiveDecision,
  beforeFrame: SkydiveFrame | null,
  afterFrame: SkydiveFrame | null,
  regionDiffFn?: SkydiveRunOptions['regionDiffFn']
): Promise<ActionEffectVerification> {
  if (!beforeFrame || !afterFrame) {
    return {
      status: 'uncertain',
      reason: 'Missing before or after frame for target-scoped verification',
    };
  }

  const coords = extractCoordinates(decision);
  const rawIdx =
    typeof decision.args?.element_index === 'number'
      ? decision.args.element_index
      : typeof decision.args?.elementIndex === 'number'
      ? decision.args.elementIndex
      : undefined;

  // 1. Prefer target-specific AX element state change
  const beforeAx = parseAxSummaryLines(beforeFrame.untrustedScreenText ?? beforeFrame.summary);
  const afterAx = parseAxSummaryLines(afterFrame.untrustedScreenText ?? afterFrame.summary);
  if (beforeAx.length > 0 && afterAx.length > 0) {
    const beforeEl = findMatchingAxLine(beforeAx, rawIdx, coords.x, coords.y);
    const afterEl = findMatchingAxLine(afterAx, rawIdx, coords.x, coords.y);

    if (beforeEl && !afterEl) {
      return {
        status: 'verified',
        method: 'ax_state',
        reason: `Target AX element [${beforeEl.index}] ${beforeEl.role} disappeared after action`,
      };
    }
    if (beforeEl && afterEl && beforeEl.raw !== afterEl.raw) {
      return {
        status: 'verified',
        method: 'ax_state',
        reason: `Target AX element [${beforeEl.index}] ${beforeEl.role} state changed`,
      };
    }
    if (beforeEl && afterEl && beforeEl.raw === afterEl.raw) {
      // Only check pixel region if target element text looks unchanged (e.g., canvas/custom control)
      const region = resolveTargetRegion(decision, beforeFrame);
      if (!region) {
        return {
          status: 'uncertain',
          reason: `Target AX element [${beforeEl.index}] ${beforeEl.role} did not change after action`,
        };
      }
    }
  }

  // 2. Fallback to cropped pixel region diff around the target
  const region = resolveTargetRegion(decision, beforeFrame);
  if (region) {
    let diff: number | null = null;
    if (regionDiffFn) {
      diff = await regionDiffFn(beforeFrame, afterFrame, region);
    } else if (beforeFrame.base64 && afterFrame.base64) {
      diff = await computeCanvasRegionDiff(beforeFrame.base64, afterFrame.base64, region);
    }
    if (diff !== null) {
      const REGION_DIFF_THRESHOLD = 0.015;
      if (diff >= REGION_DIFF_THRESHOLD) {
        return {
          status: 'verified',
          method: 'region_diff',
          reason: `Target region changed (diff=${diff.toFixed(4)})`,
        };
      }
      return {
        status: 'uncertain',
        reason: `No significant pixel change near target (diff=${diff.toFixed(4)} < ${REGION_DIFF_THRESHOLD})`,
      };
    }
  }

  return {
    status: 'uncertain',
    reason: 'No target-scoped AX state change or pixel region diff available to verify effect',
  };
}

function classifyDecisionRisk(decision: SkydiveDecision): RiskLevel {
  if (decision.riskLevel) {
    return decision.riskLevel;
  }
  const tool = normalizeToolName(decision.tool);
  const args = decision.args || {};

  if (tool === 'run_shell') {
    return isDestructiveCommandClient(String(args.command || args.cmd || '')) ? 'High' : 'Low';
  }
  if (tool === 'write_file') {
    return 'High';
  }
  if (tool === 'gui_action' || tool === 'execute_computer_action' || tool === 'computer_action') {
    return isGuiActionDestructive(args) ? 'High' : 'Low';
  }
  if (tool.includes('delete') || tool.includes('remove') || tool.includes('drop')) {
    return 'High';
  }
  return 'Low';
}

function buildIntentForDecision(decision: SkydiveDecision): ActionIntent {
  const tool = normalizeToolName(decision.tool);
  const args = decision.args || {};
  return {
    naturalLanguageIntent: decision.thought || `Execute ${tool}`,
    targetAppBundleId: String(args.app || args.targetAppBundleId || 'unknown.active_app'),
    targetElementDescription: String(args.element || args.path || args.command || tool),
    intendedStateChange:
      tool === 'write_file'
        ? 'FileOperation'
        : tool === 'run_shell'
        ? 'SystemChange'
        : tool === 'gui_type' || tool === 'inject_text'
        ? 'DataEntry'
        : 'Navigate',
  };
}

function parseJsonDecision(rawText: string): SkydiveDecision | null {
  const codeBlockMatch = /```(?:json)?\s*([\s\S]*?)```/.exec(rawText);
  const candidate = codeBlockMatch ? codeBlockMatch[1].trim() : rawText.trim();
  try {
    const parsed = JSON.parse(candidate);
    const tool = parsed.tool || parsed.name || parsed.action;
    if (typeof tool === 'string') {
      return {
        thought: parsed.thought || parsed.reasoning || 'Executing step',
        tool: normalizeToolName(tool),
        args: parsed.args || parsed.arguments || parsed.parameters || {},
        targetX: typeof parsed.targetX === 'number' ? parsed.targetX : undefined,
        targetY: typeof parsed.targetY === 'number' ? parsed.targetY : undefined,
        boundingBox: Array.isArray(parsed.boundingBox) ? parsed.boundingBox : undefined,
        guideInstruction: parsed.guideInstruction,
        done: tool === 'finish' || Boolean(parsed.done),
        summary: parsed.summary || parsed.args?.summary,
      };
    }
  } catch {
    // Fallback regex extraction
    const match = /\{[\s\S]*"(?:tool|name|action)"\s*:\s*"([^"]+)"[\s\S]*\}/.exec(rawText);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        const tool = parsed.tool || parsed.name || parsed.action;
        if (typeof tool === 'string') {
          return {
            thought: parsed.thought || 'Executing step',
            tool: normalizeToolName(tool),
            args: parsed.args || parsed.arguments || parsed.parameters || {},
            done: tool === 'finish' || Boolean(parsed.done),
            summary: parsed.summary || parsed.args?.summary,
          };
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

export class SkydiveRunner {
  private goal = '';
  private status: SkydiveLoopStatus = 'idle';
  private executionMode: ExecutionMode = 'do';
  private speedMode: SpeedMode = 'default';
  private stepCount = 0;
  private maxSteps = SPEED_PRESETS.default.maxSteps;
  private history: SkydiveStepRecord[] = [];
  private steeringQueue: string[] = [];
  private pauseReason: string | null = null;
  private finalSummary: string | null = null;
  private error: string | null = null;
  private cancelled = false;
  private paused = false;
  private allowanceWarningEmitted = false;
  private lastActionLatencyMs: number | null = null;
  private totalActionLatencyMs = 0;
  private executedActionCount = 0;
  private runStartedAtMs: number | null = null;
  private runEndedAtMs: number | null = null;
  private tier1Checks = 0;
  private tier2Escalations = 0;
  private injectionWarnings = 0;
  private abortController: AbortController | null = null;
  private resumeWaiters: Array<() => void> = [];
  private allowance = new AllowanceTracker();
  private listeners = new Set<(snapshot: SkydiveSnapshot) => void>();
  private activeSession: SkydiveSessionController = globalSkydiveSession;
  private activeAnnotations: AnnotationStore = globalAnnotationStore;
  private activePrivacy: PrivacyRetentionManager = globalPrivacyRetention;
  private activeOnEvent?: (event: SkydiveLoopEvent) => void;

  private computeActionsPerMinute(): number {
    if (this.executedActionCount === 0 || this.runStartedAtMs === null) {
      return 0;
    }
    const end = this.runEndedAtMs ?? nowHighResMs();
    const elapsedMs = Math.max(end - this.runStartedAtMs, 1000);
    return Math.round((this.executedActionCount / (elapsedMs / 60_000)) * 10) / 10;
  }

  public getSnapshot(): SkydiveSnapshot {
    const avgActionLatencyMs =
      this.executedActionCount > 0
        ? Math.round((this.totalActionLatencyMs / this.executedActionCount) * 100) / 100
        : 0;

    return {
      goal: this.goal,
      status: this.status,
      executionMode: this.executionMode,
      speedMode: this.speedMode,
      stepCount: this.stepCount,
      maxSteps: this.maxSteps,
      history: this.history.map((h) => ({ ...h })),
      pendingSteering: [...this.steeringQueue],
      allowance: this.allowance.getStatus(),
      pauseReason: this.pauseReason,
      finalSummary: this.finalSummary,
      error: this.error,
      lastActionLatencyMs: this.lastActionLatencyMs,
      avgActionLatencyMs,
      actionsPerMinute: this.computeActionsPerMinute(),
      tier1Checks: this.tier1Checks,
      tier2Escalations: this.tier2Escalations,
      injectionWarnings: this.injectionWarnings,
      updatedAtMs: Date.now(),
    };
  }

  public subscribe(listener: (snapshot: SkydiveSnapshot) => void): () => void {
    this.listeners.add(listener);
    try {
      listener(this.getSnapshot());
    } catch (err) {
      console.error('[SkydiveRunner] Subscriber error:', err);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Injects a mid-task user redirection into the active loop context queue
   * WITHOUT resetting stepCount, completed history, or session state.
   */
  public steer(instruction: string, resumeIfPaused: boolean = true): void {
    const trimmed = String(instruction || '').trim();
    if (!trimmed) {
      return;
    }
    this.steeringQueue.push(trimmed);
    this.emit({ type: 'steering_queued', instruction: trimmed });
    this.notify();

    if (resumeIfPaused && this.paused && !this.cancelled) {
      this.resume();
    }
  }

  public pause(reason: string = 'paused_by_user'): void {
    if (this.status === 'idle' || this.status === 'completed' || this.status === 'halted' || this.status === 'cancelled') {
      return;
    }
    this.paused = true;
    this.pauseReason = reason;
    this.status = 'paused';
    void this.activeSession.pause(reason);
    this.emit({ type: 'paused', reason });
    this.notify();
  }

  public resume(): void {
    if (!this.paused || this.cancelled) {
      return;
    }
    this.paused = false;
    this.pauseReason = null;
    this.status = 'running';
    void this.activeSession.resume();
    const waiters = this.resumeWaiters.splice(0, this.resumeWaiters.length);
    waiters.forEach((resolve) => resolve());
    this.emit({ type: 'resumed' });
    this.notify();
  }

  public cancel(): void {
    this.cancelled = true;
    this.paused = false;
    this.abortController?.abort();
    const waiters = this.resumeWaiters.splice(0, this.resumeWaiters.length);
    waiters.forEach((resolve) => resolve());
    if (this.status === 'running' || this.status === 'paused' || this.status === 'waiting_for_approval') {
      this.status = 'cancelled';
    }
    this.activeAnnotations.hideVirtualCursor();
    void this.activeSession.stop();
    this.emit({ type: 'cancelled' });
    this.notify();
  }

  public async run(goal: string, opts: SkydiveRunOptions = {}): Promise<SkydiveSnapshot> {
    if (
      this.status === 'running' ||
      this.status === 'paused' ||
      this.status === 'waiting_for_approval'
    ) {
      throw new Error(
        `A Skydive task is already running (${this.status}: "${this.goal}"). Wait for it to finish, steer it, or stop it first.`
      );
    }

    this.activeSession = opts.session ?? globalSkydiveSession;
    this.activeAnnotations = opts.annotations ?? globalAnnotationStore;
    this.activePrivacy = opts.privacy ?? globalPrivacyRetention;
    this.activeOnEvent = opts.onEvent;

    const speedMode: SpeedMode = opts.speedMode ?? this.activeSession.getState().speedMode ?? 'default';
    const executionMode: ExecutionMode =
      opts.executionMode ?? this.activeSession.getState().executionMode ?? 'do';
    const preset = SPEED_PRESETS[speedMode];
    const settleMs = typeof opts.settleMs === 'number' ? Math.max(0, opts.settleMs) : preset.settleMs;
    const maxSteps =
      typeof opts.maxSteps === 'number' && opts.maxSteps > 0 ? Math.floor(opts.maxSteps) : preset.maxSteps;

    this.goal = goal;
    this.status = 'running';
    this.executionMode = executionMode;
    this.speedMode = speedMode;
    this.stepCount = 0;
    this.maxSteps = maxSteps;
    this.history = [];
    this.steeringQueue = [];
    this.pauseReason = null;
    this.finalSummary = null;
    this.error = null;
    this.cancelled = false;
    this.paused = false;
    this.allowanceWarningEmitted = false;
    this.lastActionLatencyMs = null;
    this.totalActionLatencyMs = 0;
    this.executedActionCount = 0;
    this.runStartedAtMs = nowHighResMs();
    this.runEndedAtMs = null;
    this.tier1Checks = 0;
    this.tier2Escalations = 0;
    this.injectionWarnings = 0;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    this.allowance = new AllowanceTracker({
      maxStepsPerSession: maxSteps,
      ...opts.allowanceConfig,
    });
    this.allowance.start();

    await this.activeSession.start({
      executionMode,
      speedMode,
    });

    // React to external session pauses (e.g. user override or secure input from Rust backend)
    const unsubSession = this.activeSession.subscribe((sessionState) => {
      if (sessionState.mode === 'halted' && !this.cancelled) {
        this.cancelled = true;
        this.paused = false;
        this.abortController?.abort();
        this.status = 'halted';
        this.error = sessionState.haltReason || 'Session halted.';
        const waiters = this.resumeWaiters.splice(0, this.resumeWaiters.length);
        waiters.forEach((resolve) => resolve());
        this.notify();
      } else if (sessionState.mode === 'paused' && !this.paused && this.status === 'running') {
        this.paused = true;
        this.pauseReason = sessionState.pauseReason || 'paused_by_session';
        this.status = 'paused';
        this.emit({ type: 'paused', reason: this.pauseReason });
        this.notify();
      } else if (sessionState.mode === 'running' && this.paused) {
        this.paused = false;
        this.pauseReason = null;
        this.status = 'running';
        const waiters = this.resumeWaiters.splice(0, this.resumeWaiters.length);
        waiters.forEach((resolve) => resolve());
        this.emit({ type: 'resumed' });
        this.notify();
      }
    });

    this.emit({ type: 'started', goal, executionMode, speedMode });
    this.notify();

    // Start ephemeral screen stream when using default capture pipeline
    const ownsScreenStream = !opts.captureFrame;
    if (ownsScreenStream) {
      await globalLiveScreenStream.start({ speedMode }).catch(() => false);
    }

    // Speculative frame capture promise for overlapping observation + action
    const frameCaptureFn = opts.captureFrame ?? defaultCaptureFrame;
    let nextFramePromise: Promise<SkydiveFrame | null> | null = this.safeCaptureFrame(
      frameCaptureFn,
      signal
    );

    try {
      while (this.stepCount < this.maxSteps) {
        const canProceed = await this.waitIfPausedOrCheckHalted();
        if (!canProceed) {
          return this.getSnapshot();
        }

        const allowanceStatus = this.allowance.getStatus();
        if (allowanceStatus.state === 'exceeded') {
          this.handleAllowanceExceeded(allowanceStatus);
          const resumedAfterAllowance = await this.waitIfPausedOrCheckHalted();
          if (!resumedAfterAllowance) {
            return this.getSnapshot();
          }
          // If the user explicitly resumed after allowance warning, grant a small continuation window
          this.allowance.updateConfig({
            maxStepsPerSession: this.allowance.getConfig().maxStepsPerSession + 10,
            maxDurationMs: this.allowance.getConfig().maxDurationMs + 120_000,
          });
        } else if (allowanceStatus.state === 'warning' && !this.allowanceWarningEmitted) {
          this.allowanceWarningEmitted = true;
          this.activePrivacy.recordSafetyFlag({
            severity: 'warning',
            category: 'allowance',
            actionSummary: 'Session allowance warning',
            reason: allowanceStatus.message || 'Approaching session allowance limit.',
          });
          this.emit({ type: 'allowance_warning', status: allowanceStatus });
        }

        const frame = nextFramePromise ? await nextFramePromise : null;
        nextFramePromise = null;

        if (!(await this.waitIfPausedOrCheckHalted())) {
          return this.getSnapshot();
        }

        const nextStepNumber = this.stepCount + 1;
        const steeringMessages = this.steeringQueue.splice(0, this.steeringQueue.length);

        const decision = opts.decideNextStep
          ? await opts.decideNextStep({
              goal,
              stepNumber: nextStepNumber,
              maxSteps: this.maxSteps,
              executionMode: this.executionMode,
              speedMode: this.speedMode,
              history: this.history.map((h) => ({ ...h })),
              frame,
              steeringMessages,
              signal,
            })
          : await this.defaultDecideNextStep({
              goal,
              stepNumber: nextStepNumber,
              maxSteps: this.maxSteps,
              executionMode: this.executionMode,
              speedMode: this.speedMode,
              history: this.history,
              frame,
              steeringMessages,
              signal,
            });

        if (!(await this.waitIfPausedOrCheckHalted())) {
          return this.getSnapshot();
        }

        const normalizedTool = normalizeToolName(decision.tool);
        this.stepCount = nextStepNumber;
        this.activeSession.incrementStep();
        this.allowance.recordStep();
        this.emit({ type: 'step_start', stepNumber: nextStepNumber, decision });
        this.notify();

        if (decision.done || normalizedTool === 'finish') {
          const summary =
            decision.summary ||
            decision.args?.summary ||
            decision.thought ||
            'Goal completed.';
          this.status = 'completed';
          this.finalSummary = summary;
          this.activeAnnotations.hideVirtualCursor();
          await this.activeSession.stop();
          this.emit({ type: 'completed', summary });
          this.notify();
          return this.getSnapshot();
        }

        const record: SkydiveStepRecord = {
          stepNumber: nextStepNumber,
          thought: decision.thought,
          tool: normalizedTool,
          args: decision.args || {},
          executionMode: this.executionMode,
          steeringConsumed: steeringMessages.length > 0 ? steeringMessages : undefined,
          timestamp: Date.now(),
        };
        const appBundleId = frame?.appBundleId ?? decision.args?.app;
        const dispatchId = globalDispatchTracker.begin(
          nextStepNumber,
          normalizedTool,
          appBundleId
        );

        // GUIDE MODE: NEVER execute OS input — emit visual guidance annotations only.
        if (this.executionMode === 'guide' && isOsInputTool(normalizedTool)) {
          this.emitGuideAnnotations(nextStepNumber, decision);
          record.guidedOnly = true;
          record.result = {
            guided: true,
            message: decision.guideInstruction || decision.thought,
          };
          globalDispatchTracker.markDisposition(dispatchId, 'not_dispatched', 'guide_mode_only');
          globalDispatchTracker.markVerification(
            dispatchId,
            'skipped',
            'Guide mode does not execute OS input.'
          );
          this.history.push(record);
          this.emit({ type: 'guide_annotation', stepNumber: nextStepNumber, decision });
          this.emit({ type: 'step_complete', record });
          this.notify();

          nextFramePromise = this.safeCaptureFrame(frameCaptureFn, signal);
          await sleep(settleMs, signal);
          continue;
        }

        // DO MODE: run Two-Tier Real-Time Safety Stack before action commit.
        const untrustedScreenText = frame?.untrustedScreenText ?? frame?.summary;
        const safetyEval = await evaluateTwoTierSafety(
          {
            tool: normalizedTool,
            args: decision.args || {},
            thought: decision.thought,
            userGoal: goal,
            untrustedScreenText,
            appBundleId,
            policyMode: this.activeSession.getState().policyMode,
          },
          opts.tier2Reviewer
        );
        this.tier1Checks += 1;
        if (safetyEval.tier2) {
          this.tier2Escalations += 1;
        }
        if (safetyEval.tier1.injectionSignals.length > 0) {
          this.injectionWarnings += 1;
          this.activePrivacy.recordSafetyFlag({
            severity: safetyEval.finalVerdict === 'block' ? 'blocked' : 'warning',
            category: 'policy',
            appBundleId,
            actionSummary: `Injection signal during ${normalizedTool}`,
            screenStateSummary: frame?.summary,
            reason: `Signals: ${safetyEval.tier1.injectionSignals.join(', ')}`,
          });
        }

        if (safetyEval.finalVerdict === 'block') {
          const reason =
            safetyEval.tier2?.rationale ||
            safetyEval.tier1.reasons.join('; ') ||
            'Action blocked by two-tier safety stack.';
          record.skippedReason = reason;
          record.error = reason;
          globalDispatchTracker.markDisposition(dispatchId, 'not_dispatched', reason);
          globalDispatchTracker.markVerification(dispatchId, 'skipped', reason);
          this.history.push(record);
          this.activePrivacy.recordSafetyFlag({
            severity: 'blocked',
            category: mapPauseCategoryToFlag(safetyEval.tier1.mandatoryPauseCategory),
            appBundleId,
            actionSummary: `${normalizedTool} blocked by safety stack`,
            screenStateSummary: frame?.summary,
            reason,
          });
          this.emit({ type: 'approval_denied', stepNumber: nextStepNumber, tool: normalizedTool, reason });
          this.emit({ type: 'step_complete', record });
          this.notify();
          continue;
        }

        // DO MODE: check risk & mandatory pause approval gate.
        const riskLevel = classifyDecisionRisk(decision);
        const requiresPauseApproval = safetyEval.finalVerdict === 'pause_for_user';
        if (requiresPauseApproval) {
          const pauseReason =
            safetyEval.tier2?.rationale ||
            safetyEval.tier1.reasons.join('; ') ||
            'Action requires user confirmation.';
          this.activePrivacy.recordSafetyFlag({
            severity: 'warning',
            category: mapPauseCategoryToFlag(safetyEval.tier1.mandatoryPauseCategory),
            appBundleId,
            actionSummary: `${normalizedTool} paused for confirmation`,
            screenStateSummary: frame?.summary,
            reason: pauseReason,
          });
        }

        if (riskLevel !== 'Low' || requiresPauseApproval) {
          const effectiveRisk: RiskLevel = riskLevel !== 'Low' ? riskLevel : 'High';
          this.status = 'waiting_for_approval';
          this.notify();

          const approval = opts.approveAction
            ? await opts.approveAction(decision, effectiveRisk)
            : await requireActionApproval(buildIntentForDecision(decision), {
                targetAppName: decision.args?.app,
                overrideRiskLevel: effectiveRisk,
              });

          if (!approval.approved) {
            const reason = approval.reason || 'Action rejected by approval gate.';
            record.skippedReason = reason;
            record.error = reason;
            globalDispatchTracker.markDisposition(dispatchId, 'not_dispatched', reason);
            globalDispatchTracker.markVerification(dispatchId, 'skipped', reason);
            this.history.push(record);
            this.activePrivacy.recordSafetyFlag({
              severity: 'blocked',
              category: requiresPauseApproval
                ? mapPauseCategoryToFlag(safetyEval.tier1.mandatoryPauseCategory)
                : 'destructive',
              appBundleId,
              actionSummary: `${normalizedTool} blocked`,
              reason,
            });
            this.status = 'running';
            this.emit({ type: 'approval_denied', stepNumber: nextStepNumber, tool: normalizedTool, reason });
            this.emit({ type: 'step_complete', record });
            this.notify();
            continue;
          }

          this.status = 'running';
          this.notify();
        }

        // Final safety check right before action commit!
        if (!(await this.waitIfPausedOrCheckHalted())) {
          globalDispatchTracker.markDisposition(dispatchId, 'not_dispatched', 'paused_or_halted');
          globalDispatchTracker.markVerification(dispatchId, 'skipped');
          return this.getSnapshot();
        }

        // Stale-frame guard: refuse to dispatch OS input from an expired observation
        const maxFrameAgeMs = opts.maxFrameAgeMs ?? 3000;
        if (
          isOsInputTool(normalizedTool) &&
          frame &&
          typeof frame.timestamp === 'number' &&
          Date.now() - frame.timestamp > maxFrameAgeMs
        ) {
          const ageMs = Date.now() - frame.timestamp;
          const staleReason = `stale_frame: observed frame is ${ageMs}ms old (limit ${maxFrameAgeMs}ms)`;
          record.skippedReason = staleReason;
          globalDispatchTracker.markDisposition(dispatchId, 'not_dispatched', staleReason);
          globalDispatchTracker.markVerification(dispatchId, 'skipped', staleReason);
          this.history.push(record);
          this.emit({ type: 'step_complete', record });
          this.notify();
          continue;
        }

        // Update virtual cursor to moving/clicking before executing
        const coords = extractCoordinates(decision);
        if (typeof coords.x === 'number' && typeof coords.y === 'number') {
          this.activeAnnotations.setVirtualCursor({
            x: coords.x,
            y: coords.y,
            state: 'moving',
            label: decision.thought,
            visible: true,
          });
        }

        const actionStartMs = nowHighResMs();
        try {
          // Run action (supporting native AXPress for pixel-accurate focus-safe clicks)
          const actionArgs = decision.args || {};
          const actionPromise = opts.executeAction
            ? opts.executeAction(decision, { stepNumber: nextStepNumber, signal })
            : normalizedTool === 'ax_press' || normalizedTool === 'perform_accessibility_action'
            ? (async () => {
                const idx = parseElementIndex(actionArgs);
                return await performAccessibilityAction(idx, String(actionArgs.action || 'AXPress'));
              })()
            : executeAgentTool(normalizedTool, actionArgs);

          const actionResult = await actionPromise;
          const actionLatencyMs = Math.max(0, Math.round((nowHighResMs() - actionStartMs) * 100) / 100);
          this.lastActionLatencyMs = actionLatencyMs;
          this.totalActionLatencyMs += actionLatencyMs;
          this.executedActionCount += 1;
          record.result = actionResult;

          // Overlapping observation + action: start capturing frame N+1 while step N settles!
          let afterFrame: SkydiveFrame | null = null;
          if (!signal.aborted) {
            nextFramePromise = this.safeCaptureFrame(frameCaptureFn, signal);
          }

          await sleep(settleMs, signal);

          if (nextFramePromise) {
            afterFrame = await nextFramePromise;
            // Reuse the resolved after-frame directly for step N+1 (zero redundant capture)
            nextFramePromise = Promise.resolve(afterFrame);
          }

          if (
            actionResult &&
            typeof actionResult === 'object' &&
            'success' in actionResult &&
            (actionResult as { success?: unknown }).success === false
          ) {
            const failNote =
              typeof (actionResult as { message?: unknown }).message === 'string'
                ? (actionResult as { message: string }).message
                : 'Action reported success: false';
            globalDispatchTracker.markDisposition(dispatchId, 'partial', failNote);
            globalDispatchTracker.markVerification(dispatchId, 'failed', failNote);
          } else if (isOsInputTool(normalizedTool)) {
            const verification = await verifyExpectedActionEffect(
              decision,
              frame,
              afterFrame,
              opts.regionDiffFn
            );
            if (verification.status === 'verified') {
              globalDispatchTracker.markDisposition(dispatchId, 'dispatched');
              globalDispatchTracker.markVerification(dispatchId, 'verified', verification.reason);
            } else {
              globalDispatchTracker.markDisposition(dispatchId, 'uncertain', verification.reason);
              globalDispatchTracker.markVerification(dispatchId, 'pending', verification.reason);
            }
          } else {
            globalDispatchTracker.markDisposition(dispatchId, 'dispatched');
            globalDispatchTracker.markVerification(dispatchId, 'skipped', 'Non-OS tool');
          }

          if (typeof coords.x === 'number' && typeof coords.y === 'number') {
            this.activeAnnotations.setVirtualCursor({
              x: coords.x,
              y: coords.y,
              state: 'clicking',
              label: decision.thought,
              visible: true,
            });
            this.activeAnnotations.showClickRipple(coords.x, coords.y, 700);
          }

          if (typeof coords.x === 'number' && typeof coords.y === 'number') {
            this.activeAnnotations.setVirtualCursor({
              x: coords.x,
              y: coords.y,
              state: 'idle',
              visible: true,
            });
          }
        } catch (err: any) {
          record.error = err?.message || String(err);
          globalDispatchTracker.markDisposition(dispatchId, 'uncertain', record.error);
          globalDispatchTracker.markVerification(dispatchId, 'failed', record.error);
          // Still opportunistically capture next frame so planner sees the error state
          if (!signal.aborted) {
            nextFramePromise = this.safeCaptureFrame(frameCaptureFn, signal);
          }
          await sleep(settleMs, signal);
        }

        this.history.push(record);
        this.emit({ type: 'step_complete', record });
        this.notify();
      }

      // Step budget exhausted
      const msg = `Reached max steps (${this.maxSteps}) without finishing.`;
      this.status = 'failed';
      this.error = msg;
      this.activeAnnotations.hideVirtualCursor();
      await this.activeSession.stop();
      this.emit({ type: 'failed', error: msg });
      this.notify();
      return this.getSnapshot();
    } catch (err: any) {
      if (this.cancelled) {
        return this.getSnapshot();
      }
      const msg = err?.message || String(err);
      this.status = 'failed';
      this.error = msg;
      this.activeAnnotations.hideVirtualCursor();
      await this.activeSession.stop();
      this.emit({ type: 'failed', error: msg });
      this.notify();
      return this.getSnapshot();
    } finally {
      this.runEndedAtMs = nowHighResMs();
      if (ownsScreenStream) {
        globalLiveScreenStream.stop();
      }
      unsubSession();
      this.abortController = null;
    }
  }

  private emitGuideAnnotations(stepNumber: number, decision: SkydiveDecision): void {
    const coords = extractCoordinates(decision);
    const label = decision.guideInstruction || decision.thought || `Step ${stepNumber}`;

    if (coords.boundingBox) {
      const [bx, by, bw, bh] = coords.boundingBox;
      this.activeAnnotations.showHighlight(bx, by, bw, bh, label, 8000);
    }

    if (
      typeof coords.fromX === 'number' &&
      typeof coords.fromY === 'number' &&
      typeof coords.x === 'number' &&
      typeof coords.y === 'number'
    ) {
      this.activeAnnotations.showArrow(coords.fromX, coords.fromY, coords.x, coords.y, label, 8000);
      this.activeAnnotations.showGuideStep(stepNumber, coords.fromX, coords.fromY, label, 8000);
    } else if (typeof coords.x === 'number' && typeof coords.y === 'number') {
      this.activeAnnotations.showCircle(coords.x, coords.y, 26, label, 8000);
      this.activeAnnotations.showGuideStep(stepNumber, coords.x, coords.y, label, 8000);
      this.activeAnnotations.setVirtualCursor({
        x: coords.x,
        y: coords.y,
        state: 'pointing',
        label,
        visible: true,
      });
    } else {
      this.activeAnnotations.showCallout(80, 80, `Step ${stepNumber}: ${label}`, 8000);
    }
  }

  private handleAllowanceExceeded(status: AllowanceStatus): void {
    const reason = status.message || 'allowance_exceeded';
    this.paused = true;
    this.pauseReason = reason;
    this.status = 'paused';
    void this.activeSession.pause(`allowance_exceeded: ${reason}`);
    this.emit({ type: 'allowance_exceeded', status });
    this.emit({ type: 'paused', reason });
    this.notify();
  }

  private async waitIfPausedOrCheckHalted(): Promise<boolean> {
    if (this.cancelled) {
      return false;
    }

    if (isHaltActive()) {
      const reason = 'Emergency kill switch is active.';
      this.cancelled = true;
      this.status = 'halted';
      this.error = reason;
      this.activeAnnotations.hideVirtualCursor();
      await this.activeSession.halt(reason);
      this.emit({ type: 'halted', reason });
      this.notify();
      return false;
    }

    if (this.activeSession.getState().mode === 'halted') {
      const reason = this.activeSession.getState().haltReason || 'Session halted.';
      this.cancelled = true;
      this.status = 'halted';
      this.error = reason;
      this.activeAnnotations.hideVirtualCursor();
      this.emit({ type: 'halted', reason });
      this.notify();
      return false;
    }

    while (this.paused && !this.cancelled) {
      await new Promise<void>((resolve) => {
        this.resumeWaiters.push(resolve);
      });
      if (this.cancelled) {
        return false;
      }
      if (isHaltActive()) {
        const reason = 'Emergency kill switch is active.';
        this.cancelled = true;
        this.status = 'halted';
        this.error = reason;
        this.activeAnnotations.hideVirtualCursor();
        await this.activeSession.halt(reason);
        this.emit({ type: 'halted', reason });
        this.notify();
        return false;
      }
    }

    return !this.cancelled;
  }

  private safeCaptureFrame(
    captureFrame: (signal: AbortSignal) => Promise<SkydiveFrame | null>,
    signal: AbortSignal
  ): Promise<SkydiveFrame | null> {
    return captureFrame(signal).catch(() => null);
  }

  private async defaultDecideNextStep(ctx: SkydiveStepContext): Promise<SkydiveDecision> {
    const tools = getAvailableAgentTools();
    const systemPrompt = `You are Skydive, Aeio's real-time computer-use agent.
Mode: ${ctx.executionMode} (${ctx.executionMode === 'guide' ? 'guide the user visually without executing OS input' : 'execute actions carefully'}).
Available tools: ${JSON.stringify(tools.map((t) => t.name))}.
Respond with a single JSON block: {"thought": "...", "tool": "...", "args": {...}}`;

    const historyText = ctx.history
      .slice(-6)
      .map((h) => `Step ${h.stepNumber}: ${h.tool}(${JSON.stringify(h.args)}) -> ${h.error ? `ERR: ${h.error}` : JSON.stringify(h.result)}`)
      .join('\n');

    const steeringText =
      ctx.steeringMessages.length > 0
        ? `\nUSER STEERING UPDATE:\n${ctx.steeringMessages.join('\n')}`
        : '';

    const rawFrameText = ctx.frame?.untrustedScreenText ?? ctx.frame?.summary;
    const frameText = rawFrameText
      ? rawFrameText
      : ctx.frame?.width && ctx.frame?.height
      ? `Screen resolution: ${ctx.frame.width}x${ctx.frame.height}`
      : '';

    const goalAndScreenBlock = rawFrameText
      ? wrapUntrustedScreenContext(ctx.goal, frameText)
      : `Goal: ${ctx.goal}${frameText ? `\nCurrent screen: ${frameText}` : ''}`;

    let images: string[] | undefined;
    let modelImageDims: { width: number; height: number } | undefined;
    if (ctx.frame?.base64) {
      const compressed = await compressFrameForModel(
        ctx.frame.base64,
        ctx.frame.width,
        ctx.frame.height
      );
      images = [compressed.base64];
      modelImageDims = { width: compressed.imageWidth, height: compressed.imageHeight };
    }

    const messages: ProviderMessage[] = [
      {
        role: 'user',
        content: `${goalAndScreenBlock}\nStep: ${ctx.stepNumber}/${ctx.maxSteps}\n${historyText}${steeringText}\nDecide the next action.`,
        ...(images ? { images } : {}),
      },
    ];

    const res = await orchestrateChat(messages, {
      systemPrompt,
      temperature: 0.1,
    });
    const parsed = parseJsonDecision(res.content);
    if (!parsed) {
      return {
        thought: res.content.slice(0, 200),
        tool: 'finish',
        args: { summary: res.content.slice(0, 400) },
        done: true,
        summary: res.content.slice(0, 400),
      };
    }

    // Map coordinates predicted on a downscaled image back to global OS logical points
    if (
      modelImageDims &&
      ctx.frame?.width &&
      ctx.frame?.height &&
      typeof parsed.targetX === 'number' &&
      typeof parsed.targetY === 'number'
    ) {
      const mapped = scaledImageToLogicalPoint(
        parsed.targetX,
        parsed.targetY,
        modelImageDims.width,
        modelImageDims.height,
        {
          pixelWidth: ctx.frame.width,
          pixelHeight: ctx.frame.height,
          logicalWidth: ctx.frame.logicalWidth,
          logicalHeight: ctx.frame.logicalHeight,
          originX: ctx.frame.originX,
          originY: ctx.frame.originY,
          scaleFactor: ctx.frame.scaleFactor,
        }
      );
      parsed.targetX = mapped.x;
      parsed.targetY = mapped.y;
    }

    return parsed;
  }

  private emit(event: SkydiveLoopEvent): void {
    try {
      this.activeOnEvent?.(event);
    } catch (err) {
      console.error('[SkydiveRunner] Event callback error:', err);
    }
  }

  private notify(): void {
    const snapshot = this.getSnapshot();
    this.listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch (err) {
        console.error('[SkydiveRunner] Listener error:', err);
      }
    });
  }
}

export const globalSkydiveRunner = new SkydiveRunner();
