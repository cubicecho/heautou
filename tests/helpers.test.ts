import { existsSync } from 'node:fs';
import { tempDir } from './helpers.ts';

/** The folder the test makes, checked once the file is done. */
const made = vi.hoisted(() => {
  const folder = { path: '' };
  // After hooks run last registered first: hoisted above the import of helpers.ts, this one runs after its cleanup.
  afterAll(() => {
    expect(folder.path).not.toBe('');
    expect(existsSync(folder.path)).toBe(false);
  });
  return folder;
});

describe('tempDir', () => {
  it('makes a folder that is removed once the test file is done', () => {
    made.path = tempDir();

    expect(existsSync(made.path)).toBe(true);
  });
});
