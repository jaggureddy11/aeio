import { describe, expect, it } from 'vitest';
import {
  SkydiveFrame,
  SkydiveDecision,
  SkydiveRunner,
  verifyExpectedActionEffect,
} from '../lib/agent/realtimeLoop';
import { globalDispatchTracker } from '../lib/safety/dispatchTracker';

describe('P1.2 target-scoped action verification', () => {
  const clickSaveDecision: SkydiveDecision = {
    thought: 'Click Save button',
    tool: 'gui_click',
    args: { x: 412, y: 240, app: 'com.apple.textedit' },
    targetX: 412,
    targetY: 240,
  };

  it('returns uncertain when only an unrelated part of the screen changed', async () => {
    const before: SkydiveFrame = {
      timestamp: Date.now(),
      hash: 'frame-hash-aaa',
      untrustedScreenText: [
        'App: TextEdit (com.apple.textedit)',
        '[0] AXButton "Save" @(412,240)',
        '[1] AXStaticText "12:00 PM" @(1300,12)',
      ].join('\n'),
    };
    const after: SkydiveFrame = {
      timestamp: Date.now() + 200,
      hash: 'frame-hash-bbb', // global hash changed!
      untrustedScreenText: [
        'App: TextEdit (com.apple.textedit)',
        '[0] AXButton "Save" @(412,240)',
        '[1] AXStaticText "12:01 PM" @(1300,12)', // unrelated clock ticked
      ].join('\n'),
    };

    const res = await verifyExpectedActionEffect(clickSaveDecision, before, after);
    expect(res.status).toBe('uncertain');
  });

  it('verifies when target AX element state changes', async () => {
    const before: SkydiveFrame = {
      timestamp: Date.now(),
      untrustedScreenText: [
        'App: TextEdit (com.apple.textedit)',
        '[0] AXButton "Save" @(412,240)',
      ].join('\n'),
    };
    const after: SkydiveFrame = {
      timestamp: Date.now() + 200,
      untrustedScreenText: [
        'App: TextEdit (com.apple.textedit)',
        '[0] AXButton "Saved" @(412,240)',
      ].join('\n'),
    };

    const res = await verifyExpectedActionEffect(clickSaveDecision, before, after);
    expect(res.status).toBe('verified');
    expect(res.method).toBe('ax_state');
  });

  it('verifies when target AX element disappears after action (e.g. closing dialog)', async () => {
    const before: SkydiveFrame = {
      timestamp: Date.now(),
      untrustedScreenText: [
        'App: TextEdit (com.apple.textedit)',
        '[3] AXButton "OK" @(500,300)',
      ].join('\n'),
    };
    const after: SkydiveFrame = {
      timestamp: Date.now() + 200,
      untrustedScreenText: [
        'App: TextEdit (com.apple.textedit)',
        '[0] AXStaticText "Done" @(100,100)',
      ].join('\n'),
    };

    const res = await verifyExpectedActionEffect(
      { thought: 'Dismiss dialog', tool: 'ax_press', args: { element_index: 3 } },
      before,
      after
    );
    expect(res.status).toBe('verified');
    expect(res.method).toBe('ax_state');
  });

  it('uses target-region pixel diff when available', async () => {
    const before: SkydiveFrame = {
      timestamp: Date.now(),
      hash: 'h1',
      width: 1280,
      height: 720,
      originX: 0,
      originY: 0,
      scaleFactor: 1,
    };
    const after: SkydiveFrame = {
      timestamp: Date.now() + 200,
      hash: 'h2',
      width: 1280,
      height: 720,
      originX: 0,
      originY: 0,
      scaleFactor: 1,
    };

    // Unchanged target region -> uncertain even though frame hash changed
    const unchanged = await verifyExpectedActionEffect(
      clickSaveDecision,
      before,
      after,
      async () => 0.002
    );
    expect(unchanged.status).toBe('uncertain');

    // Changed target region -> verified
    const changed = await verifyExpectedActionEffect(
      clickSaveDecision,
      before,
      after,
      async () => 0.085
    );
    expect(changed.status).toBe('verified');
    expect(changed.method).toBe('region_diff');
  });

  it('SkydiveRunner marks unrelated global change as uncertain in dispatchTracker', async () => {
    globalDispatchTracker.clear();
    const runner = new SkydiveRunner();
    let captureCount = 0;

    await runner.run('Click Save', {
      executionMode: 'do',
      settleMs: 1,
      maxSteps: 3,
      captureFrame: async () => {
        captureCount += 1;
        return {
          timestamp: Date.now(),
          hash: `hash-${captureCount}`,
          untrustedScreenText: [
            'App: TextEdit (com.apple.textedit)',
            '[0] AXButton "Save" @(412,240)',
            `[1] AXStaticText "Tick ${captureCount}" @(1300,12)`,
          ].join('\n'),
        };
      },
      decideNextStep: async (ctx) => {
        if (ctx.stepNumber === 1) {
          return clickSaveDecision;
        }
        return { thought: 'Done', tool: 'finish', args: { summary: 'done' }, done: true };
      },
      executeAction: async () => ({ success: true }),
      regionDiffFn: async () => 0.0,
    });

    const records = globalDispatchTracker.getRecent(5);
    const clickRecord = records.find((r) => r.tool === 'gui_click');
    expect(clickRecord).toBeDefined();
    expect(clickRecord?.disposition).toBe('uncertain');
    expect(clickRecord?.verification).toBe('pending');
  });
});
