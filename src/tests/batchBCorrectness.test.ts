import { describe, it, expect, vi, beforeEach } from 'vitest';
import { groundElementOnScreen } from '../lib/agent/tools/guiVisionTool';
import { useSettingsStore } from '../stores/settingsStore';

describe('M0.5 Batch B — Item 6: Pixel to logical point conversion per display', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSettingsStore.getState().setGroundingEndpointUrl('');
  });

  it('converts 2x Retina center pixel on secondary display (origin 1440,0) to logical points (2160,450)', async () => {
    const res = await groundElementOnScreen(
      'center button',
      {
        base64: 'fake',
        width: 2880,
        height: 1800,
        logicalWidth: 1440,
        logicalHeight: 900,
        originX: 1440,
        originY: 0,
        scaleFactor: 2,
      } as unknown as { filePath: string; base64: string; width: number; height: number }
    );

    expect(res.coordinate.x).toBe(2160);
    expect(res.coordinate.y).toBe(450);
  });
});
