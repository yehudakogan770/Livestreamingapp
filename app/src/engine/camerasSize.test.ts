import { describe, expect, test, vi } from 'vitest';
import { resize, fullResolution } from './cameras';

const track = (width: number, max: number) => {
  const applyConstraints = vi.fn(() => Promise.resolve());
  const t = { getSettings: () => ({ width }), getCapabilities: () => ({ width: { max } }), getConstraints: () => ({}), applyConstraints };
  return t as unknown as MediaStreamTrack & { applyConstraints: typeof applyConstraints };
};

describe('camera size', () => {
  test('a webcam already at its largest size is not restarted for auto-framing', () => {
    fullResolution('a', 'cam1', true);
    const t = track(1920, 1920);
    resize(t, 'cam1');
    expect(t.applyConstraints).not.toHaveBeenCalled();
    fullResolution('a', 'cam1', false);
  });

  test('a 4K camera goes to full size for auto-framing', () => {
    fullResolution('a', 'cam2', true);
    const t = track(1920, 3840);
    resize(t, 'cam2');
    expect(t.applyConstraints).toHaveBeenCalledOnce();
    fullResolution('a', 'cam2', false);
  });

  test('back at the usual size: nothing to change', () => {
    const t = track(1920, 3840);
    resize(t, 'cam3');
    expect(t.applyConstraints).not.toHaveBeenCalled();
  });
});
