import { describe, expect, it } from 'vitest';
import { pageSpot } from './browser';

describe('clicks on a web page’s picture', () => {
  const box = { left: 100, top: 50, width: 800, height: 600 };
  it('land on the same spot of the page, past the bars around a fitted page', () => {
    // A 1600 × 900 page fitted in 800 × 600: 450 tall, 75 of bar above and below.
    expect(pageSpot(box, 1600, 900, 'contain', 500, 350)).toEqual({ x: 0.5, y: 0.5 });
    expect(pageSpot(box, 1600, 900, 'contain', 100, 125)).toEqual({ x: 0, y: 0 });
    expect(pageSpot(box, 1600, 900, 'contain', 500, 60)).toBeNull();
  });
  it('a page filling the picture (cover) is cut at the sides', () => {
    // 1600 × 900 covering 800 × 600: 1066.7 wide, 133.3 cut each side.
    const s = pageSpot(box, 1600, 900, 'cover', 100, 50)!;
    expect(s.x).toBeCloseTo(0.125);
    expect(s.y).toBe(0);
  });
  it('nothing for an empty picture', () => {
    expect(pageSpot({ left: 0, top: 0, width: 0, height: 0 }, 1600, 900, 'contain', 0, 0)).toBeNull();
  });
});
