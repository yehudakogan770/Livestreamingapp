import { describe, expect, it } from 'vitest';
import { RgtFormatError, readRgt, registrationName, writeRgt, type RgtBank } from './rgt';

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u16 = (n: number) => [n >> 8, n & 0xff];
const gpm = (type: number, data: number[]) => [...ascii('GPm'), type, ...u16(data.length), ...data];

/** A bank laid out as Tyros keyboards save one: header, sequence, eight registrations (two used), end. */
function tyrosBank(): Uint8Array {
  const regs: number[][] = [
    [
      ...gpm(1, ascii('Sax 3')),
      ...gpm(2, [0x7f, 4, 0x7f, 0x7f, 6, 6, 7, 2, 5, 6]),
      ...gpm(7, [0x16, 0x84, 0, 0x0a, 0x2a, 0x32, 0x36, 0x36, 4, 0x0a, 0, 0, 0, 0, 2]),
    ],
    [],
    [...gpm(1, ascii('Drop'))],
    [],
    [],
    [],
    [],
    [],
  ];
  const body: number[] = [...ascii('BHd'), 1, ...u16(36), ...new Array(36).fill(0xff)];
  for (const r of regs) body.push(...ascii('BHd'), 0, ...u16(r.length), ...r);
  body.push(...ascii('FEnd'), 0, 0);
  const total = 22 + body.length;
  const header = [0x0c, 0x12, ...ascii('RGST'), 0, 2, 0, 2, (total >>> 24) & 0xff, (total >>> 16) & 0xff, (total >>> 8) & 0xff, total & 0xff, 0, 0x70];
  return Uint8Array.from([...ascii('SpfF'), 0, 16, ...header, ...body]);
}

describe('Registration Memory banks (.rgt container)', () => {
  it('reads a bank and writes it back to the same bytes', () => {
    const bytes = tyrosBank();
    const bank = readRgt(bytes);
    expect(bank.registrations).toHaveLength(8);
    expect(bank.registrations.map(registrationName)).toEqual(['Sax 3', null, 'Drop', null, null, null, null, null]);
    expect(bank.registrations[0]!.map((g) => g.type)).toEqual([1, 2, 7]);
    expect(bank.sequence.every((b) => b === 0xff)).toBe(true);
    expect([...writeRgt(bank)]).toEqual([...bytes]);
  });

  it('sets the file length in the header when a bank changes', () => {
    const bank: RgtBank = readRgt(tyrosBank());
    bank.registrations[1] = [{ type: 1, data: Uint8Array.from(ascii('Build')) }];
    const out = writeRgt(bank);
    const again = readRgt(out);
    expect(registrationName(again.registrations[1]!)).toBe('Build');
    expect(((out[16]! << 24) | (out[17]! << 16) | (out[18]! << 8) | out[19]!) >>> 0).toBe(out.length);
  });

  it('refuses what is not a whole bank', () => {
    const bytes = tyrosBank();
    expect(() => readRgt(bytes.subarray(0, bytes.length - 3))).toThrow(RgtFormatError);
    expect(() => readRgt(Uint8Array.from([...bytes, 0]))).toThrow(RgtFormatError);
    expect(() => readRgt(Uint8Array.from(ascii('MThd\0\0\0\x06')))).toThrow(RgtFormatError);
  });
});
