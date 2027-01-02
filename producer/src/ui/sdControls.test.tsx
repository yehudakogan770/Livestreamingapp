import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Knob } from './sdControls';

const range = { min: 0, max: 1, default: 0, unit: '%' } as const;

describe('Knob', () => {
  it('is named by its label', () => {
    render(<Knob label="Cutoff" value={0.5} range={range} onChange={() => {}} />);
    expect(screen.getByRole('slider', { name: 'Cutoff' })).toBeTruthy();
  });

  it('a knob shown without a label (a macro) still has a name for screen readers', () => {
    render(<Knob label="" name="Macro 1" value={0.5} range={range} onChange={() => {}} />);
    expect(screen.getByRole('slider', { name: 'Macro 1' })).toBeTruthy();
  });
});
