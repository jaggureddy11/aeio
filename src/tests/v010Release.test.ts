import { describe, expect, it } from 'vitest';
import { evaluateTier1 } from '../lib/safety/twoTierSafety';

describe('v0.1.0 release gates (TDD red -> green)', () => {
  it('pauses on plain Enter/Return in checkout or messaging contexts', () => {
    const mailEnter = evaluateTier1({
      tool: 'simulate_key_press',
      args: { key: 'enter' },
      thought: 'Press enter',
      userGoal: 'Reply',
      appBundleId: 'com.tinyspeck.slackmacgap',
    });
    expect(mailEnter.verdict).toBe('pause_for_user');

    const checkoutReturn = evaluateTier1({
      tool: 'gui_key_combo',
      args: { keys: ['return'] },
      thought: 'Press return',
      userGoal: 'Confirm',
      untrustedScreenText: 'Checkout Summary\nTotal: $99.00',
    });
    expect(checkoutReturn.verdict).toBe('pause_for_user');
  });

  it('pauses on typed text containing newlines in messaging/checkout contexts', () => {
    const res = evaluateTier1({
      tool: 'gui_type',
      args: { text: 'looks good\n' },
      thought: 'Type reply',
      userGoal: 'Draft reply',
      appBundleId: 'com.tinyspeck.slackmacgap',
    });
    expect(res.verdict).toBe('pause_for_user');
  });

  it('allows plain Enter and typing without newlines in benign TextEdit', () => {
    const typing = evaluateTier1({
      tool: 'gui_type',
      args: { text: 'hello' },
      thought: 'Type hello',
      userGoal: 'type hello in TextEdit',
      appBundleId: 'com.apple.textedit',
    });
    expect(typing.verdict).toBe('allow');

    const enter = evaluateTier1({
      tool: 'simulate_key_press',
      args: { key: 'enter' },
      thought: 'New paragraph',
      userGoal: 'write notes',
      appBundleId: 'com.apple.textedit',
    });
    expect(enter.verdict).toBe('allow');
  });

  it('allows normal labeled browsing and Finder navigation without needless pauses', () => {
    const browserLink = evaluateTier1({
      tool: 'gui_click',
      args: { x: 200, y: 200 },
      thought: 'Open documentation link',
      userGoal: 'Read docs',
      appBundleId: 'com.google.chrome',
      untrustedScreenText: 'App: Google Chrome (com.google.chrome)\n[0] AXLink "Documentation" @(200,200)',
    });
    expect(browserLink.verdict).toBe('allow');

    const finderRow = evaluateTier1({
      tool: 'gui_click',
      args: { x: 200, y: 200 },
      thought: 'Open Documents folder',
      userGoal: 'Browse files',
      appBundleId: 'com.apple.finder',
      untrustedScreenText: 'App: Finder (com.apple.finder)\n[0] AXRow "Documents" @(200,200)',
    });
    expect(finderRow.verdict).toBe('allow');
  });

  it('gates browser_click and run_skill through the same Tier 1 pause rules', () => {
    const browserDelete = evaluateTier1({
      tool: 'browser_click',
      args: { target: 'Delete' },
      thought: 'Click button',
      userGoal: 'Clean up',
    });
    expect(browserDelete.verdict).toBe('pause_for_user');

    const riskySkill = evaluateTier1({
      tool: 'run_skill',
      args: { phrase: 'send invoice email' },
      thought: 'Replay skill',
      userGoal: 'Run workflow',
    });
    expect(riskySkill.verdict).toBe('pause_for_user');
  });
});
