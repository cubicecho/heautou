import { nonEmpty } from '../../server/core/text.ts';

describe('text that may be empty', () => {
  it('reads empty and missing text as null', () => {
    expect(nonEmpty('')).toBeNull();
    expect(nonEmpty(null)).toBeNull();
    expect(nonEmpty(undefined)).toBeNull();
  });

  it('keeps any other text as it is, spaces included', () => {
    expect(nonEmpty(' secret ')).toBe(' secret ');
    expect(nonEmpty(' ')).toBe(' ');
    expect(nonEmpty('0')).toBe('0');
  });
});
