import { createExpiringMap } from '../../server/core/expiring-map.ts';
import { MS_PER_SECOND } from '../../server/core/wire.ts';

/** How long an entry lasts in these tests, in seconds. */
const LIFETIME_SECONDS = 10;

describe('the expiring map', () => {
  it('forgets an entry once its time is up, and a key set again lasts from then', () => {
    let clock = 0;
    const map = createExpiringMap<string>(LIFETIME_SECONDS, () => clock);
    map.set('a', 'first');
    map.set('b', 'second');
    clock = (LIFETIME_SECONDS / 2) * MS_PER_SECOND;
    map.set('a', 'again');
    clock = LIFETIME_SECONDS * MS_PER_SECOND;
    expect(map.get('b')).toBeNull();
    expect(map.get('a')).toBe('again');
    expect(map.take('a')).toBe('again');
    expect(map.get('a')).toBeNull();
  });

  it('keeps no more than its cap, dropping the oldest first', () => {
    const map = createExpiringMap<number>(LIFETIME_SECONDS, () => 0, 2);
    map.set('a', 1);
    map.set('b', 2);
    map.set('c', 3);
    expect([map.get('a'), map.get('b'), map.get('c')]).toEqual([null, 2, 3]);
  });

  it('adds many entries without a pass over the whole map each time', () => {
    let clock = 0;
    const map = createExpiringMap<true>(LIFETIME_SECONDS, () => clock);
    const count = 200_000;
    const started = performance.now();
    for (let index = 0; index < count; index += 1) {
      clock = index;
      map.set(String(index), true);
    }
    // A pass over every entry on each set would take minutes here; pruning from the front takes well under one.
    expect(performance.now() - started).toBeLessThan(MS_PER_SECOND * 5);
    expect(map.get(String(count - 1))).toBe(true);
    expect(map.get('0')).toBeNull();
  });
});
