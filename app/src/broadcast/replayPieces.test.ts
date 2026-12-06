import { describe, expect, test } from 'vitest';
import { piecesFor, type Piece } from './replay';

const piece = (start: number, end: number, bytes: number): Piece => ({ blob: new Blob([new Uint8Array(bytes)]), start, end });

describe('replay pieces', () => {
  test('a piece stopped just after it started is left out (the player could not open it)', () => {
    const pieces = [piece(0, 3000, 90_000), piece(3000, 6000, 90_000), piece(6000, 6040, 300)];
    expect(piecesFor(pieces, 5000, 6040).map((p) => p.start)).toEqual([0, 3000]);
  });
});
