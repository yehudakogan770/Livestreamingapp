import { describe, expect, test } from 'vitest';
import { LEAST, scaleFor, stepTextSize } from './textSize';

describe('the console always fits the window', () => {
  test('Fit fills a big screen (up to Large) and shrinks on a laptop', () => {
    expect(scaleFor('auto', 2560, 1400)).toBe(1.15);
    expect(scaleFor('auto', 1920, 1040)).toBe(1.15);
    // A 1080p laptop at 150%: about 1280 × 650 left for the window.
    const s = scaleFor('auto', 1280, 650);
    expect(s).toBeLessThan(1);
    expect(1280 / s).toBeGreaterThanOrEqual(LEAST.w);
    expect(650 / s).toBeGreaterThanOrEqual(LEAST.h);
  });

  test('a size chosen by hand is never so big that the console no longer fits', () => {
    expect(scaleFor('xlarge', 2560, 1400)).toBe(1.3);
    const s = scaleFor('large', 1280, 650);
    expect(1280 / s).toBeGreaterThanOrEqual(LEAST.w);
    expect(650 / s).toBeGreaterThanOrEqual(LEAST.h);
  });

  test('Ctrl + and Ctrl − from Fit', () => {
    expect(stepTextSize('auto', 1)).toBe('large');
    expect(stepTextSize('auto', -1)).toBe('normal');
    expect(stepTextSize('xlarge', 1)).toBe('xlarge');
  });
});
