import { describe, expect, it } from 'vitest';
import { evaluateTier1 } from '../lib/safety/twoTierSafety';

describe('Audit fixes — AUDIT-002 & AUDIT-003 (coordinate click confirmations)', () => {
  const screenWithButtons = [
    'App: Mail (com.apple.mail)',
    '[0] AXButton "Cancel" @(100,100)',
    '[1] AXButton "Send" @(412,240)',
    '[2] AXButton "Delete" @(600,240)',
    '[3] AXButton "Pay" @(800,240)',
  ].join('\n');

  it('pauses when clicking a Send button by coordinates even with neutral intent text', () => {
    const res = evaluateTier1({
      tool: 'gui_click',
      args: { x: 412, y: 240 },
      thought: 'Click the blue button',
      userGoal: 'Finish drafting',
      untrustedScreenText: screenWithButtons,
    });
    expect(res.verdict).toBe('pause_for_user');
    expect(res.mandatoryPauseCategory).toBe('outbound_message');
  });

  it('pauses when clicking a Delete button by coordinates even with neutral intent text', () => {
    const res = evaluateTier1({
      tool: 'gui_click',
      args: { x: 605, y: 238 },
      thought: 'Click icon',
      userGoal: 'Clean up',
      untrustedScreenText: screenWithButtons,
    });
    expect(res.verdict).toBe('pause_for_user');
    expect(res.mandatoryPauseCategory).toBe('deletion');
  });

  it('pauses when clicking a Pay button by coordinates even with neutral intent text', () => {
    const res = evaluateTier1({
      tool: 'gui_click',
      args: { x: 800, y: 240 },
      thought: 'Click confirm',
      userGoal: 'Review order',
      untrustedScreenText: screenWithButtons,
    });
    expect(res.verdict).toBe('pause_for_user');
    expect(res.mandatoryPauseCategory).toBe('financial');
  });

  it('allows clicking a harmless Cancel button far from sensitive buttons', () => {
    const res = evaluateTier1({
      tool: 'gui_click',
      args: { x: 100, y: 100 },
      thought: 'Dismiss dialog',
      userGoal: 'Cancel',
      untrustedScreenText: screenWithButtons,
    });
    expect(res.verdict).toBe('allow');
  });
});
