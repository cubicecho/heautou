import path from 'node:path';
import { dataDir } from '../../server/core/config.ts';

describe('the data directory', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('takes a blank DATA_DIR as data/ in the working directory', () => {
    vi.stubEnv('DATA_DIR', '');
    expect(dataDir()).toBe(path.resolve('data'));
  });

  it('takes DATA_DIR as an absolute path', () => {
    vi.stubEnv('DATA_DIR', 'elsewhere');
    expect(dataDir()).toBe(path.resolve('elsewhere'));
  });
});
