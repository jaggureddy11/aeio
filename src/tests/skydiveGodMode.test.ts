import { describe, it, expect, vi } from 'vitest';
import { SkillStore, createDryRunDemoSkill } from '../lib/agent/skillStore';
import { UndoStack, createVolumeUndoEntry } from '../lib/safety/undoStack';
import { ScreenWatcher } from '../lib/vision/screenWatcher';
import { DispatchTracker } from '../lib/safety/dispatchTracker';
import { maskSensitiveText, CostGuard } from '../lib/safety/privacyRetention';
import {
  getPolicyModeBehavior,
  disarmPolicyModeOnPause,
  evaluateTier1,
} from '../lib/safety/twoTierSafety';

describe('SkillStore (Learned Skills & Voice Phrase Shortcuts)', () => {
  it('saves, matches by voice phrase, replays without LLM tokens, and round-trips JSON', async () => {
    const store = new SkillStore();
    const skill = store.saveSkill({
      name: 'Morning Setup',
      triggerPhrases: ['good morning', 'start my day'],
      description: 'Open Mail and Calendar',
      steps: [
        { tool: 'open_app', args: { name: 'Mail' }, label: 'Open Mail' },
        { tool: 'open_app', args: { name: 'Calendar' }, label: 'Open Calendar' },
      ],
    });

    expect(store.matchTrigger('Good morning!')?.id).toBe(skill.id);
    const exec = vi.fn().mockResolvedValue({ ok: true });
    const replay = await store.replaySkill(skill.id, exec);
    expect(replay.completedSteps).toBe(2);
    expect(exec).toHaveBeenCalledTimes(2);
    expect(store.getSkill(skill.id)?.runCount).toBe(1);

    const exported = store.exportJson();
    const clone = new SkillStore();
    const imported = clone.importJson(exported);
    expect(imported.imported).toBe(1);
    expect(createDryRunDemoSkill().steps.length).toBeGreaterThan(0);
  });
});

describe('UndoStack (Action-Level Undo)', () => {
  it('undoes last reversible action and preserves state cleanly', async () => {
    const stack = new UndoStack(5);
    const setVol = vi.fn().mockResolvedValue(undefined);
    stack.push(createVolumeUndoEntry(40, setVol));

    const res = await stack.undoLast();
    expect(res.undone).toBe(true);
    expect(setVol).toHaveBeenCalledWith(40);
    expect(res.entry?.undone).toBe(true);
    expect(stack.peek()).toBeUndefined();
  });
});

describe('ScreenWatcher (Passive Condition Watch)', () => {
  it('triggers on text_contains and auto-stops', async () => {
    const watcher = new ScreenWatcher();
    const onTriggered = vi.fn();
    watcher.startWatch(
      {
        label: 'Build Watcher',
        condition: 'text_contains',
        targetText: 'build succeeded',
        intervalMs: 250,
        onTriggered,
      },
      async () => ({ signature: 'sig1', text: 'Compiling... Build Succeeded!' })
    );

    await new Promise((r) => setTimeout(r, 60));
    expect(onTriggered).toHaveBeenCalledTimes(1);
    expect(watcher.getActiveWatches().length).toBe(0);
  });
});

describe('DispatchTracker (5-State Execution Lineage)', () => {
  it('tracks disposition, verification, and uncertain count', () => {
    const tracker = new DispatchTracker();
    const id1 = tracker.begin(1, 'gui_click', 'com.apple.Safari');
    tracker.markDisposition(id1, 'uncertain', 'Window moved mid-click');
    tracker.markVerification(id1, 'pending');
    expect(tracker.getUncertainCount()).toBe(1);
    expect(tracker.getRecord(id1)?.disposition).toBe('uncertain');
  });
});

describe('Sensitive Text Masking, CostGuard & Policy Modes', () => {
  it('masks Luhn-valid cards, API keys, SSNs, and inline passwords', () => {
    const sample =
      'card 4111 1111 1111 1111 key sk-abc1234567890 ssn 123-45-6789 password=mySecretValue';
    const { masked, redactions } = maskSensitiveText(sample);
    expect(masked).toContain('[REDACTED_CARD]');
    expect(masked).toContain('[REDACTED_KEY]');
    expect(masked).toContain('[REDACTED_SSN]');
    expect(masked).toContain('[REDACTED_SECRET]');
    expect(masked).not.toContain('mySecretValue');
    expect(redactions).toBeGreaterThanOrEqual(4);
  });

  it('enforces $0 strict local-only mode and warning/exceeded budget states', () => {
    const guard = new CostGuard({ maxSessionUsd: 0 });
    expect(guard.checkCanCallCloud(0.01).state).toBe('local_only_blocked');

    guard.setMaxSessionUsd(1.0);
    guard.recordSpend(0.85);
    expect(guard.getStatus().state).toBe('warning');
    guard.recordSpend(0.2);
    expect(guard.checkCanCallCloud(0.01).state).toBe('exceeded');
  });

  it('supports standard/reduced/unattended policy modes and disarms unattended on pause', () => {
    expect(getPolicyModeBehavior('standard').pauseCategories).toContain('system_change');
    expect(getPolicyModeBehavior('reduced').pauseCategories).not.toContain('system_change');
    expect(disarmPolicyModeOnPause('unattended')).toBe('standard');
    expect(disarmPolicyModeOnPause('reduced')).toBe('reduced');

    const credCheck = evaluateTier1({
      tool: 'gui_type',
      args: { text: 'password=12345' },
      userGoal: 'Fill login',
      policyMode: 'unattended',
    });
    expect(credCheck.verdict).toBe('pause_for_user');
  });
});
