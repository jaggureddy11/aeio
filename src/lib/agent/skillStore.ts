import { evaluateTwoTierSafety } from '../safety/twoTierSafety';
import { isHaltActive } from '../safety/killSwitch';
import { globalSkydiveSession } from '../safety/skydiveSession';

export interface SkillStep {
  tool: string;
  args: Record<string, any>;
  label: string;
}

export interface LearnedSkill {
  id: string;
  name: string;
  triggerPhrases: string[];
  description: string;
  steps: SkillStep[];
  createdAt: number;
  lastRunAt?: number;
  runCount: number;
}

export interface SaveSkillInput {
  id?: string;
  name: string;
  triggerPhrases?: string[];
  description?: string;
  steps: SkillStep[];
  createdAt?: number;
  lastRunAt?: number;
  runCount?: number;
}

export type SkillPatch = Partial<
  Pick<LearnedSkill, 'name' | 'triggerPhrases' | 'description' | 'steps'>
>;

export type SkillStepExecutor = (step: SkillStep) => Promise<any>;

export interface SkillReplayResult {
  skill: LearnedSkill;
  completedSteps: number;
  failedStep?: SkillStep;
  error?: string;
}

export interface SkillImportResult {
  imported: number;
  skipped: number;
  errors: string[];
}

interface ExportedSkillsPayload {
  version: 1;
  skills: LearnedSkill[];
}

const DEFAULT_STORAGE_KEY = 'aeio.learned_skills.v1';

function generateSkillId(): string {
  return `skill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isPlainRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneStep(step: SkillStep): SkillStep {
  let clonedArgs: Record<string, any> = {};
  try {
    clonedArgs = JSON.parse(JSON.stringify(step.args ?? {}));
  } catch {
    clonedArgs = { ...(step.args ?? {}) };
  }
  return {
    tool: step.tool,
    args: clonedArgs,
    label: step.label,
  };
}

function cloneSkill(skill: LearnedSkill): LearnedSkill {
  return {
    id: skill.id,
    name: skill.name,
    triggerPhrases: [...skill.triggerPhrases],
    description: skill.description,
    steps: skill.steps.map(cloneStep),
    createdAt: skill.createdAt,
    ...(skill.lastRunAt !== undefined ? { lastRunAt: skill.lastRunAt } : {}),
    runCount: skill.runCount,
  };
}

function isValidSkillStep(value: unknown): value is SkillStep {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.tool === 'string' &&
    value.tool.trim().length > 0 &&
    isPlainRecord(value.args) &&
    typeof value.label === 'string'
  );
}

function isValidLearnedSkill(value: unknown): value is LearnedSkill {
  if (!isPlainRecord(value)) return false;
  if (typeof value.id !== 'string' || value.id.trim().length === 0) return false;
  if (typeof value.name !== 'string' || value.name.trim().length === 0) return false;
  if (
    !Array.isArray(value.triggerPhrases) ||
    !value.triggerPhrases.every((phrase) => typeof phrase === 'string')
  ) {
    return false;
  }
  if (typeof value.description !== 'string') return false;
  if (!Array.isArray(value.steps) || !value.steps.every(isValidSkillStep)) return false;
  if (typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)) return false;
  if (
    value.lastRunAt !== undefined &&
    (typeof value.lastRunAt !== 'number' || !Number.isFinite(value.lastRunAt))
  ) {
    return false;
  }
  if (
    typeof value.runCount !== 'number' ||
    !Number.isFinite(value.runCount) ||
    value.runCount < 0
  ) {
    return false;
  }
  return true;
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Returns a built-in zero-key, zero-risk offline Dry-Run Demo skill
 * (scroll/highlight walkthrough) inspired by Freefall's "See it work first".
 */
export function createDryRunDemoSkill(): LearnedSkill {
  return {
    id: 'builtin-dry-run-demo',
    name: 'Dry-Run Demo Walkthrough',
    triggerPhrases: [
      'dry run demo',
      'see it work first',
      'show me a demo',
      'run demo walkthrough',
    ],
    description:
      'Safe, offline, zero-token walkthrough demonstrating scroll and highlight actions without modifying any files or pressing destructive keys.',
    steps: [
      {
        tool: 'demo_highlight',
        args: { target: 'active_window', durationMs: 800, color: '#38bdf8' },
        label: 'Highlight the current workspace area',
      },
      {
        tool: 'demo_scroll',
        args: { direction: 'down', amount: 240, dryRun: true },
        label: 'Preview a gentle downward scroll',
      },
      {
        tool: 'demo_highlight',
        args: { target: 'primary_action', durationMs: 800, color: '#4ade80' },
        label: 'Highlight a sample target element',
      },
      {
        tool: 'demo_scroll',
        args: { direction: 'up', amount: 240, dryRun: true },
        label: 'Return scroll position to the top',
      },
    ],
    createdAt: 0,
    runCount: 0,
  };
}

/**
 * Persistent store for learned reusable skills and voice phrase shortcuts.
 * Replays execute stored steps directly with zero LLM tokens.
 */
export class SkillStore {
  private readonly storageKey: string;
  private skills = new Map<string, LearnedSkill>();
  private listeners = new Set<() => void>();

  constructor(storageKey: string = DEFAULT_STORAGE_KEY) {
    this.storageKey = storageKey;
    this.load();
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
        console.error('[SkillStore] Listener error:', err);
      }
    });
  }

  private load(): void {
    const storage = getSafeLocalStorage();
    if (!storage) return;
    try {
      const raw = storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : isPlainRecord(parsed) && Array.isArray(parsed.skills)
          ? parsed.skills
          : [];
      for (const item of list) {
        if (isValidLearnedSkill(item)) {
          this.skills.set(item.id, cloneSkill(item));
        }
      }
    } catch {
      // Ignore corrupt storage or unavailable runtime storage.
    }
  }

  private persist(): void {
    const storage = getSafeLocalStorage();
    if (!storage) return;
    try {
      const payload: ExportedSkillsPayload = {
        version: 1,
        skills: Array.from(this.skills.values()),
      };
      storage.setItem(this.storageKey, JSON.stringify(payload));
    } catch {
      // Safely ignore storage quota / restricted-environment errors.
    }
  }

  saveSkill(input: SaveSkillInput): LearnedSkill {
    const skill: LearnedSkill = {
      id: input.id && input.id.trim().length > 0 ? input.id.trim() : generateSkillId(),
      name: input.name.trim(),
      triggerPhrases: (input.triggerPhrases ?? [])
        .map((phrase) => phrase.trim())
        .filter((phrase) => phrase.length > 0),
      description: input.description?.trim() ?? '',
      steps: input.steps.map(cloneStep),
      createdAt: input.createdAt ?? Date.now(),
      ...(input.lastRunAt !== undefined ? { lastRunAt: input.lastRunAt } : {}),
      runCount: input.runCount ?? 0,
    };
    this.skills.set(skill.id, skill);
    this.persist();
    this.notify();
    return cloneSkill(skill);
  }

  getSkill(id: string): LearnedSkill | null {
    const skill = this.skills.get(id);
    return skill ? cloneSkill(skill) : null;
  }

  listSkills(): LearnedSkill[] {
    return Array.from(this.skills.values())
      .map(cloneSkill)
      .sort((a, b) => (b.lastRunAt ?? b.createdAt) - (a.lastRunAt ?? a.createdAt));
  }

  deleteSkill(id: string): boolean {
    const deleted = this.skills.delete(id);
    if (deleted) {
      this.persist();
      this.notify();
    }
    return deleted;
  }

  updateSkill(id: string, patch: SkillPatch): LearnedSkill | null {
    const existing = this.skills.get(id);
    if (!existing) return null;

    const updated: LearnedSkill = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.triggerPhrases !== undefined
        ? {
            triggerPhrases: patch.triggerPhrases
              .map((phrase) => phrase.trim())
              .filter((phrase) => phrase.length > 0),
          }
        : {}),
      ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
      ...(patch.steps !== undefined ? { steps: patch.steps.map(cloneStep) } : {}),
    };

    this.skills.set(id, updated);
    this.persist();
    this.notify();
    return cloneSkill(updated);
  }

  /**
   * Matches a spoken or typed utterance against skill names and triggerPhrases.
   * Priority: exact (3) > prefix (2) > substring (1), breaking ties by longest phrase.
   */
  matchTrigger(utterance: string): LearnedSkill | null {
    const normalized = normalizeText(utterance);
    if (!normalized) return null;

    let bestSkill: LearnedSkill | null = null;
    let bestScore = 0;
    let bestLength = 0;

    for (const skill of this.skills.values()) {
      const candidates = [skill.name, ...skill.triggerPhrases];
      for (const rawCandidate of candidates) {
        const candidate = normalizeText(rawCandidate);
        if (!candidate) continue;

        let score = 0;
        if (normalized === candidate) {
          score = 3;
        } else if (normalized.startsWith(candidate)) {
          score = 2;
        } else if (normalized.includes(candidate)) {
          score = 1;
        }

        if (
          score > bestScore ||
          (score > 0 && score === bestScore && candidate.length > bestLength)
        ) {
          bestScore = score;
          bestLength = candidate.length;
          bestSkill = skill;
        }
      }
    }

    return bestSkill ? cloneSkill(bestSkill) : null;
  }

  /**
   * Sequentially replays a saved skill through the injected step executor
   * with zero LLM calls. Updates runCount and lastRunAt regardless of step failure.
   */
  async replaySkill(id: string, executor: SkillStepExecutor): Promise<SkillReplayResult> {
    const skill = this.skills.get(id);
    if (!skill) {
      throw new Error(`Skill not found: ${id}`);
    }

    const stepsToRun = skill.steps.map(cloneStep);
    let completedSteps = 0;
    let failedStep: SkillStep | undefined;
    let errorMessage: string | undefined;

    for (const step of stepsToRun) {
      if (isHaltActive()) {
        failedStep = cloneStep(step);
        errorMessage = 'Skill replay stopped: Emergency Kill Switch is tripped.';
        break;
      }
      const sessionState = globalSkydiveSession.getState();
      if (sessionState.mode === 'paused' || sessionState.mode === 'halted') {
        failedStep = cloneStep(step);
        errorMessage = `Skill replay stopped: Skydive session is ${sessionState.mode}.`;
        break;
      }
      const safety = await evaluateTwoTierSafety({
        tool: step.tool,
        args: step.args,
        userGoal: `Replay skill: ${skill.name}`,
        policyMode: sessionState.policyMode,
      });
      if (safety.finalVerdict === 'block' || safety.finalVerdict === 'pause_for_user') {
        failedStep = cloneStep(step);
        errorMessage =
          safety.tier1.reasons.join('; ') ||
          `Skill step "${step.label}" halted by safety gate (${safety.finalVerdict}).`;
        break;
      }
      try {
        await executor(step);
        completedSteps += 1;
      } catch (err) {
        failedStep = cloneStep(step);
        errorMessage = err instanceof Error ? err.message : String(err);
        break;
      }
    }

    skill.runCount += 1;
    skill.lastRunAt = Date.now();
    this.persist();
    this.notify();

    return {
      skill: cloneSkill(skill),
      completedSteps,
      ...(failedStep ? { failedStep } : {}),
      ...(errorMessage !== undefined ? { error: errorMessage } : {}),
    };
  }

  exportJson(): string {
    const payload: ExportedSkillsPayload = {
      version: 1,
      skills: Array.from(this.skills.values()).map(cloneSkill),
    };
    return JSON.stringify(payload, null, 2);
  }

  importJson(raw: string): SkillImportResult {
    const result: SkillImportResult = { imported: 0, skipped: 0, errors: [] };

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      result.errors.push(
        `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`
      );
      return result;
    }

    let items: unknown[];
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (isPlainRecord(parsed) && Array.isArray(parsed.skills)) {
      if (parsed.version !== undefined && parsed.version !== 1) {
        result.errors.push(`Unsupported skills export version: ${String(parsed.version)}`);
        return result;
      }
      items = parsed.skills;
    } else {
      result.errors.push('Expected a JSON array of skills or an object with a "skills" array.');
      return result;
    }

    let didImport = false;
    items.forEach((item, index) => {
      if (!isValidLearnedSkill(item)) {
        result.skipped += 1;
        result.errors.push(`Skipped invalid skill at index ${index}.`);
        return;
      }
      this.skills.set(item.id, cloneSkill(item));
      result.imported += 1;
      didImport = true;
    });

    if (didImport) {
      this.persist();
      this.notify();
    }

    return result;
  }

  createDryRunDemoSkill(): LearnedSkill {
    return createDryRunDemoSkill();
  }
}

export const globalSkillStore = new SkillStore();
