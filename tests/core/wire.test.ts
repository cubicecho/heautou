import {
  formatDuration,
  formatUtcMoment,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
} from '../../server/core/wire.ts';

/** How many of a unit a test counts. */
const SOME = 15;

describe('a duration in words', () => {
  it('counts seconds under a minute, rounding up', () => {
    expect(formatDuration(0)).toBe('1 second');
    expect(formatDuration(1)).toBe('1 second');
    expect(formatDuration(39.2)).toBe('40 seconds');
    expect(formatDuration(SECONDS_PER_MINUTE - 1)).toBe('59 seconds');
  });

  it('counts minutes under an hour, rounding up so a wait never ends early', () => {
    expect(formatDuration(SECONDS_PER_MINUTE)).toBe('1 minute');
    expect(formatDuration(SECONDS_PER_MINUTE + 1)).toBe('2 minutes');
    expect(formatDuration(SOME * SECONDS_PER_MINUTE)).toBe('15 minutes');
    expect(formatDuration(SECONDS_PER_HOUR - SECONDS_PER_MINUTE)).toBe('59 minutes');
  });

  it('rounds hours and days, saying "about" when it rounded', () => {
    expect(formatDuration(SECONDS_PER_HOUR - 1)).toBe('about an hour');
    expect(formatDuration(SECONDS_PER_HOUR)).toBe('an hour');
    expect(formatDuration(2 * SECONDS_PER_HOUR)).toBe('2 hours');
    expect(formatDuration(SOME * SECONDS_PER_HOUR + SECONDS_PER_MINUTE)).toBe('about 15 hours');
    expect(formatDuration(SECONDS_PER_DAY - SECONDS_PER_MINUTE)).toBe('about a day');
    expect(formatDuration(SECONDS_PER_DAY)).toBe('a day');
    expect(formatDuration(SOME * SECONDS_PER_DAY + SECONDS_PER_HOUR)).toBe('about 15 days');
    expect(formatDuration(365 * SECONDS_PER_DAY)).toBe('365 days');
  });
});

describe('a moment in words', () => {
  it('writes the day, month, year and time of day in UTC, naming the zone', () => {
    expect(formatUtcMoment(new Date('2026-12-10T10:28:46.876Z'))).toBe('10 December 2026 at 10:28 UTC');
    expect(formatUtcMoment(new Date('2026-01-02T23:05:00+02:00'))).toBe('2 January 2026 at 21:05 UTC');
  });
});
