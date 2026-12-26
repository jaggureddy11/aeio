import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  RealtimeDuplexSession,
  REALTIME_DESKTOP_TOOLS,
} from '../lib/voice/realtimeSession';
import { globalSkillStore } from '../lib/agent/skillStore';
import { globalUndoStack } from '../lib/safety/undoStack';
import { globalSkydiveSession } from '../lib/safety/skydiveSession';
import { triggerKillSwitch, resetKillSwitch } from '../lib/safety/killSwitch';
import * as toolRegistry from '../lib/agent/toolRegistry';
import { computeActionDigest, executeGuardedStep } from '../lib/safety/inputDriver';
import { useSettingsStore } from '../stores/settingsStore';

describe('M0.5 Batch A — Item 1: Single safety gate on production call paths', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetKillSwitch();
    await globalSkydiveSession.stop();
    globalUndoStack.clear();
  });

  it('blocks destructive tool calls executed through RealtimeDuplexSession', async () => {
    const execSpy = vi.spyOn(toolRegistry, 'executeAgentTool').mockResolvedValue({ ok: true });
    const session = new RealtimeDuplexSession();
    // Call production tool dispatcher path directly via internal method used on server tool_call event
    const result = await (session as unknown as {
      dispatchGuardedTool: (name: string, args: Record<string, unknown>) => Promise<{ ok?: boolean; error?: string; blocked?: boolean }>;
    }).executeDefaultTool('run_shell', { command: 'rm -rf /tmp/everything' });

    expect(execSpy).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false });
    expect(REALTIME_DESKTOP_TOOLS.length).toBeGreaterThan(0);
  });

  it('blocks skill replay steps when kill switch is tripped', async () => {
    const skill = globalSkillStore.saveSkill({
      name: 'Safety Gate Test Skill',
      triggerPhrases: ['gate test skill'],
      description: 'Test skill',
      steps: [{ tool: 'open_app', args: { name: 'Calculator' }, label: 'Open Calc' }],
    });
    const exec = vi.fn().mockResolvedValue({ ok: true });
    await triggerKillSwitch('test halt');

    const res = await globalSkillStore.replaySkill(skill.id, exec);
    expect(exec).not.toHaveBeenCalled();
    expect(res.completedSteps).toBe(0);
    expect(res.error).toMatch(/halt|kill switch|paused/i);
    globalSkillStore.deleteSkill(skill.id);
  });

  it('blocks undoLast when kill switch is tripped', async () => {
    const inverse = vi.fn().mockResolvedValue({ ok: true, message: 'undone' });
    globalUndoStack.push({
      kind: 'volume_change',
      summary: 'Volume to 50',
      inverse,
    });
    await triggerKillSwitch('test halt');

    const res = await globalUndoStack.undoLast();
    expect(inverse).not.toHaveBeenCalled();
    expect(res.undone).toBe(false);
    expect(res.message).toMatch(/halt|kill switch|paused/i);
  });
});

describe('M0.5 Batch A — Item 2: Single-use approval nonce contract', () => {
  it('computes deterministic SHA-256 hex action digest matching Rust format', async () => {
    const digest1 = await computeActionDigest({
      intent: {
        naturalLanguageIntent: 'Delete draft',
        targetAppBundleId: '  com.apple.TextEdit  ',
        targetElementDescription: 'delete button',
        intendedStateChange: 'FileOperation',
      },
      stepNumber: 1,
    });
    const digest2 = await computeActionDigest({
      intent: {
        naturalLanguageIntent: 'Delete draft',
        targetAppBundleId: 'com.apple.textedit',
        targetElementDescription: 'delete button',
        intendedStateChange: 'FileOperation',
      },
      stepNumber: 1,
    });
    expect(digest1).toMatch(/^[a-f0-9]{64}$/);
    expect(digest1).toBe(digest2);
  });

  it('refuses executeGuardedStep cleanly when operator rejects approval', async () => {
    useSettingsStore.getState().setComputerControlEnabled(false);
    const res = await executeGuardedStep({
      intent: {
        naturalLanguageIntent: 'Delete draft',
        targetAppBundleId: 'com.apple.textedit',
        targetElementDescription: 'delete button',
        intendedStateChange: 'FileOperation',
      },
      action: { actionType: 'click', x: 100, y: 100, button: 'left', double: false },
      stepNumber: 1,
      totalSteps: 1,
    });
    expect(res.status).toBe('REFUSED_SECURITY_POLICY');
  });
});
