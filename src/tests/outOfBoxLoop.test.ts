import { describe, expect, it } from 'vitest';
import { SkydiveRunner } from '../lib/agent/realtimeLoop';
import { globalDispatchTracker } from '../lib/safety/dispatchTracker';

describe('Out-of-box unified agent loop proof: "type hello in TextEdit"', () => {
  it('sees screen -> plans gui_type -> acts -> verifies AX text change -> completes', async () => {
    globalDispatchTracker.clear();
    const runner = new SkydiveRunner();
    let typed = '';
    const stepsSeen: string[] = [];

    const snapshot = await runner.run('type hello in TextEdit', {
      executionMode: 'do',
      settleMs: 1,
      maxSteps: 4,
      captureFrame: async () => ({
        timestamp: Date.now(),
        appBundleId: 'com.apple.textedit',
        untrustedScreenText: [
          'App: TextEdit (com.apple.textedit)',
          `[0] AXTextArea "Document" val="${typed}" @(100,120)`,
        ].join('\n'),
      }),
      decideNextStep: async (ctx) => {
        stepsSeen.push(`step:${ctx.stepNumber}`);
        if (ctx.stepNumber === 1) {
          return {
            thought: 'Type hello into the focused TextEdit document area',
            tool: 'gui_type',
            args: { text: 'hello', app: 'com.apple.textedit', element_index: 0 },
            targetX: 100,
            targetY: 120,
            riskLevel: 'Low',
          };
        }
        return {
          thought: 'Verified hello is now visible in TextEdit',
          tool: 'finish',
          args: { summary: 'Typed hello in TextEdit and verified via AX state.' },
          done: true,
        };
      },
      executeAction: async (decision) => {
        if (decision.tool === 'gui_type') {
          typed = String(decision.args.text || '');
          return { success: true, typed };
        }
        return { success: true };
      },
    });

    expect(snapshot.status).toBe('completed');
    expect(typed).toBe('hello');
    expect(stepsSeen).toEqual(['step:1', 'step:2']);

    const recent = globalDispatchTracker.getRecent(5);
    const typeRec = recent.find((r) => r.tool === 'gui_type');
    expect(typeRec).toBeDefined();
    expect(typeRec?.disposition).toBe('dispatched');
    expect(typeRec?.verification).toBe('verified');
  });
});
