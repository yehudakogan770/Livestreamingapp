import { fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { emptyShow } from '../engine/client';
import { ScreenSelector } from './ScreenSelector';

it('the number pad’s / * − choose the screen, but not while typing in a box', () => {
  const onSelect = vi.fn();
  const { container } = render(
    <>
      <ScreenSelector show={emptyShow()} selected="live" onSelect={onSelect} />
      <input aria-label="box" />
    </>,
  );
  fireEvent.keyDown(window, { key: '*', code: 'NumpadMultiply' });
  fireEvent.keyDown(window, { key: '-', code: 'NumpadSubtract' });
  fireEvent.keyDown(window, { key: '/', code: 'NumpadDivide' });
  fireEvent.keyDown(window, { key: 'F2', code: 'F2' });
  expect(onSelect.mock.calls.map((c) => c[0])).toEqual(['back', 'monitor', 'live', 'back']);
  onSelect.mockClear();
  fireEvent.keyDown(container.querySelector('input')!, { key: '-', code: 'NumpadSubtract' });
  fireEvent.keyDown(window, { key: '-', code: 'NumpadSubtract', ctrlKey: true });
  expect(onSelect).not.toHaveBeenCalled();
});
