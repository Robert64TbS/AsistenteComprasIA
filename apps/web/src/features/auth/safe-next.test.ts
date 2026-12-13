import { describe, expect, it } from 'vitest';
import { safeNext } from './safe-next';

describe('safeNext', () => {
  it.each([
    ['/chat', '/chat'],
    ['/chat/abc?x=1', '/chat/abc?x=1'],
    [null, '/'],
    ['https://malo.example', '/'],
    ['//malo.example', '/'],
    ['/\\malo.example', '/'],
  ])('%s → %s', (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });
});
