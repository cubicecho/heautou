/** HTTP status codes this server sends or checks. */
export const HttpStatus = {
  Ok: 200,
  Created: 201,
  NoContent: 204,
  NotModified: 304,
  Found: 302,
  SeeOther: 303,
  BadRequest: 400,
  Unauthorized: 401,
  Forbidden: 403,
  NotFound: 404,
  MethodNotAllowed: 405,
  RequestTimeout: 408,
  Conflict: 409,
  PayloadTooLarge: 413,
  UnsupportedMediaType: 415,
  TooManyRequests: 429,
  NotImplemented: 501,
  BadGateway: 502,
  ServiceUnavailable: 503,
} as const;
export type HttpStatus = (typeof HttpStatus)[keyof typeof HttpStatus];

/** Milliseconds in a second. */
export const MS_PER_SECOND = 1000;
/** Bytes in a kilobyte, for sizes shown to people. */
export const BYTES_PER_KB = 1024;
/** Bytes in a megabyte, for sizes shown to people. */
export const BYTES_PER_MB = 1_048_576;
/** Owner read and write only, for a file holding keys, secrets or sessions. */
export const FILE_MODE = 0o600;
/** Owner only, for a directory made here. One that already exists is left as it is. */
export const DIR_MODE = 0o700;
/**
 * The Postgres advisory lock a heautou process holds while it uses a database: "heautou" in ASCII, read as one 64-bit
 * number, in the decimal form a `bigint` parameter takes. Every version uses it, so an old server and a new one refuse
 * each other too.
 */
export const DATABASE_LOCK_KEY = '29384866834706293';

/** Seconds in a minute. */
export const SECONDS_PER_MINUTE = 60;
/** Seconds in an hour. */
export const SECONDS_PER_HOUR = 3600;
/** Seconds in a day. */
export const SECONDS_PER_DAY = 86_400;
/** Minutes in an hour. */
const MINUTES_PER_HOUR = 60;
/** Hours in a day. */
const HOURS_PER_DAY = 24;

/** A unit `formatDuration` words a length in, with its name and how it reads as exactly one. */
interface DurationUnit {
  name: string;
  one: string;
}
const SECOND: DurationUnit = { name: 'second', one: '1 second' };
const MINUTE: DurationUnit = { name: 'minute', one: '1 minute' };
const HOUR: DurationUnit = { name: 'hour', one: 'an hour' };
const DAY: DurationUnit = { name: 'day', one: 'a day' };

/**
 * Words a count of a unit: "1 minute", "15 minutes", "an hour".
 *
 * @param count - How many.
 * @param unit - Of what.
 * @returns The words.
 */
function countOf(count: number, unit: DurationUnit): string {
  return count === 1 ? unit.one : `${count} ${unit.name}s`;
}

/**
 * Words a length of time for a person: "40 seconds", "15 minutes", "about an hour", "365 days". Seconds and minutes
 * are rounded up, so a wait is never said to end before it does. Hours and days are rounded to the nearest, with
 * "about" in front when that changed the value.
 *
 * @param seconds - The length, in seconds. Anything under one second reads as "1 second".
 * @returns The words, to follow "in" or "at most".
 */
export function formatDuration(seconds: number): string {
  const whole = Math.max(1, Math.ceil(seconds));
  if (whole < SECONDS_PER_MINUTE) {
    return countOf(whole, SECOND);
  }
  const minutes = Math.ceil(whole / SECONDS_PER_MINUTE);
  if (minutes < MINUTES_PER_HOUR) {
    return countOf(minutes, MINUTE);
  }
  const hours = Math.round(whole / SECONDS_PER_HOUR);
  const isUnderADay = hours < HOURS_PER_DAY;
  const [count, unit, size] = isUnderADay
    ? [hours, HOUR, SECONDS_PER_HOUR]
    : [Math.round(whole / SECONDS_PER_DAY), DAY, SECONDS_PER_DAY];
  const isExact = whole === count * size;
  return isExact ? countOf(count, unit) : `about ${countOf(count, unit)}`;
}

/** The language a moment is written in for a person: English, day before month. */
const READABLE_LOCALE = 'en-GB';
/** A moment's date, as "10 December 2026". */
const READABLE_DATE = new Intl.DateTimeFormat(READABLE_LOCALE, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
/** A moment's time of day, as "10:28". */
const READABLE_TIME = new Intl.DateTimeFormat(READABLE_LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});

/**
 * Writes a moment for a person who may be in any time zone: "10 December 2026 at 10:28 UTC". The zone is named
 * because the server doesn't know the reader's.
 *
 * @param moment - The moment.
 * @returns The words.
 */
export function formatUtcMoment(moment: Date): string {
  return `${READABLE_DATE.format(moment)} at ${READABLE_TIME.format(moment)} UTC`;
}
