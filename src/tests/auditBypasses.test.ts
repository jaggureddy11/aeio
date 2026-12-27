import { describe, expect, it } from 'vitest';
import { evaluateTier1 } from '../lib/safety/twoTierSafety';
import { SkydiveRunner } from '../lib/agent/realtimeLoop';

describe('Audit bypass checks (TDD red -> green)', () => {
  it('pauses on Cmd+Enter in Mail / messaging / checkout context', () => {
    const res = evaluateTier1({
      tool: 'gui_key_combo',
      args: { keys: ['cmd', 'enter'] },
      thought: 'Confirm form',
      userGoal: 'Finish drafting reply',
      appBundleId: 'com.apple.mail',
      untrustedScreenText: 'App: Mail (com.apple.mail)\n[0] AXTextArea "Body"',
    });
    expect(res.verdict).toBe('pause_for_user');
  });

  it('pauses on Delete or Cmd+Backspace in Finder / Mail context', () => {
    const res = evaluateTier1({
      tool: 'gui_key_combo',
      args: { keys: ['cmd', 'backspace'] },
      thought: 'Press shortcut',
      userGoal: 'Organize folder',
      appBundleId: 'com.apple.finder',
    });
    expect(res.verdict).toBe('pause_for_user');
    expect(res.mandatoryPauseCategory).toBe('deletion');
  });

  it('does not silently allow coordinate click when AX label is missing/unreadable in a risky app', () => {
    const res = evaluateTier1({
      tool: 'gui_click',
      args: { x: 400, y: 260 },
      thought: 'Click the icon button',
      userGoal: 'Do next step',
      appBundleId: 'com.apple.mail',
      untrustedScreenText: 'App: Mail (com.apple.mail)\n[0] AXButton "" @(400,260)',
    });
    expect(res.verdict).toBe('pause_for_user');
  });

  it('pauses on drag to Trash even with neutral thought text', () => {
    const res = evaluateTier1({
      tool: 'gui_drag',
      args: { startX: 100, startY: 100, endX: 1200, endY: 780 },
      thought: 'Move item',
      userGoal: 'Tidy desktop',
      untrustedScreenText: 'App: Finder (com.apple.finder)\n[5] AXDockItem "Trash" @(1200,780)',
    });
    expect(res.verdict).toBe('pause_for_user');
    expect(res.mandatoryPauseCategory).toBe('deletion');
  });

  it('AUDIT-007: refuses a second concurrent SkydiveRunner.run() while busy', async () => {
    const runner = new SkydiveRunner();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const firstRun = runner.run('First long task', {
      executionMode: 'do',
      settleMs: 1,
      captureFrame: async () => ({ timestamp: Date.now() }),
      decideNextStep: async () => {
        await firstGate;
        return { thought: 'Done', tool: 'finish', args: {}, done: true };
      },
    });

    // Wait a tick so first run enters active state
    await new Promise((r) => setTimeout(r, 10));

    await expect(
      runner.run('Second overlapping task', {
        executionMode: 'do',
        settleMs: 1,
        captureFrame: async () => ({ timestamp: Date.now() }),
        decideNextStep: async () => ({ thought: 'Done', tool: 'finish', args: {}, done: true }),
      })
    ).rejects.toThrow(/already running/i);

    releaseFirst();
    const firstSnap = await firstRun;
    expect(firstSnap.status).toBe('completed');
  });
});
