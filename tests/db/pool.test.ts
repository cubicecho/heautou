import pg from 'pg';
import { openDatabase } from '../../server/db/client.ts';

/** A server nothing listens as. The pool is made before anything connects to it. */
const UNREACHABLE = 'postgres://u:p@127.0.0.1:1/db';

describe('a connection that drops while idle', () => {
  it('is logged, and does not end the process', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const end = vi.spyOn(pg.Pool.prototype, 'end');
    try {
      await openDatabase(
        { url: UNREACHABLE, dataDir: '', isProduction: false },
        { connectTimeoutMs: 0, firstRetryDelayMs: 1 },
      ).catch(() => {});
      const pool = end.mock.contexts[0] as pg.Pool;
      pool.emit('error', new Error('terminating connection'));
      expect(warn).toHaveBeenCalledWith('[db] an idle connection dropped: terminating connection');
    } finally {
      vi.restoreAllMocks();
    }
  });
});
