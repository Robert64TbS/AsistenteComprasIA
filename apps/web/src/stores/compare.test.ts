import { beforeEach, describe, expect, it } from 'vitest';
import { useCompare } from './compare';

describe('useCompare', () => {
  beforeEach(() => {
    useCompare.getState().clear();
  });

  it('agrega y quita, con tope de 4', () => {
    const { toggle } = useCompare.getState();
    for (const id of ['a', 'b', 'c', 'd']) expect(toggle(id)).toBe(true);
    expect(toggle('e')).toBe(false);
    expect(useCompare.getState().ids).toEqual(['a', 'b', 'c', 'd']);
    expect(toggle('b')).toBe(true);
    expect(useCompare.getState().ids).toEqual(['a', 'c', 'd']);
  });

  it('replace quita repetidos y recorta', () => {
    useCompare.getState().replace(['a', 'a', 'b', 'c', 'd', 'e']);
    expect(useCompare.getState().ids).toEqual(['a', 'b', 'c', 'd']);
  });
});
