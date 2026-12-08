import { describe, expect, it } from 'vitest';
import { Transport } from './transport';
import { controlChange, hands, statusAfterFailure } from './input';
import { blankStyle } from '../app/files';

describe('the transport', () => {
  it('plays in C major until a chord is played (the style itself stays written over C Maj7)', () => {
    const t = new Transport();
    expect(t.chord).toEqual({ root: 0, type: 'maj' });
    const s = blankStyle();
    t.setStyle(s);
    expect(s.source).toEqual({ root: 0, type: 'maj7' });
    expect(t.chord).toEqual({ root: 0, type: 'maj' });
  });

  it('shows nothing loading before Play is pressed', () => {
    expect(new Transport().position().loading).toBe(false);
  });
});

describe('a keyboard plugged in (Web MIDI)', () => {
  it('asks to "Allow the keyboard again" only after a real refusal', () => {
    expect(statusAfterFailure('denied')).toBe('denied');
    // Not asked yet (no prompt could be shown, the page opened without a tap): offer "Use my keyboard".
    expect(statusAfterFailure('prompt')).toBe('off');
    expect(statusAfterFailure('granted')).toBe('off');
  });
});

describe('Fade In / Out on the transport', () => {
  it('while stopped, the button arms Fade In (again: disarms)', () => {
    const t = new Transport();
    expect(t.position().fade).toBeNull();
    t.fadeButton();
    expect(t.position().fade).toBe('armed');
    t.fadeButton();
    expect(t.position().fade).toBeNull();
  });
});

describe('the sustain pedal (MIDI CC 64)', () => {
  it("holds Play live's right hand from 64 up, lets go below", () => {
    controlChange(64, 127);
    expect(hands.sustaining()).toBe(true);
    controlChange(64, 0);
    expect(hands.sustaining()).toBe(false);
    // Other controllers change nothing.
    controlChange(1, 127);
    expect(hands.sustaining()).toBe(false);
  });
});
