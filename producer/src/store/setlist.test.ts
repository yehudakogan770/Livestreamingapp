import { describe, expect, it } from 'vitest';
import { cleanSetList, moveInSetList, stepSetList } from './setlist';

describe('set list', () => {
  const ids = ['a', 'b', 'c'];
  it('goes to the previous and next style', () => {
    expect(stepSetList(ids, 'b', 1)).toBe('c');
    expect(stepSetList(ids, 'b', -1)).toBe('a');
    expect(stepSetList(ids, 'c', 1)).toBeNull();
    expect(stepSetList(ids, 'a', -1)).toBeNull();
  });
  it('from a style not in the list, Next goes to the first', () => {
    expect(stepSetList(ids, 'z', 1)).toBe('a');
    expect(stepSetList(ids, 'z', -1)).toBeNull();
  });
  it('moves an entry', () => {
    expect(moveInSetList(ids, 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveInSetList(ids, 0, 5)).toEqual(ids);
  });
  it('keeps only ids, each once', () => {
    expect(cleanSetList(['a', 1, 'a', null, '', 'b'])).toEqual(['a', 'b']);
  });
});
