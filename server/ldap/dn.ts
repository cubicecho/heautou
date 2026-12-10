// Distinguished names as RFC 4514 writes them: `uid=ada,ou=people,dc=home,dc=lan`.
import { isIP } from 'node:net';

/** One `type=value` pair of a name. */
export interface Ava {
  type: string;
  value: string;
}

/** One component of a name: usually one pair, several when joined with `+`. */
export type Rdn = readonly Ava[];

/** A name, most specific component first. The root DSE's name is empty. */
export type Dn = readonly Rdn[];

/** A name that is not RFC 4514 syntax. */
export class DnError extends Error {
  /**
   * @param message - What is wrong with the name.
   */
  constructor(message: string) {
    super(message);
    this.name = 'DnError';
  }
}

/** An attribute type: a name, or a numeric OID. */
const TYPE_PATTERN = /^(?:[A-Za-z][A-Za-z0-9-]*|\d+(?:\.\d+)*)$/;
/** Two hex digits, as an escaped byte. */
const HEX_PAIR = /^[0-9A-Fa-f]{2}$/;
/** The characters that end a value or need a look: the separators, the escape and those refused unescaped. */
const SPECIAL_CHARS = /[,;+\\"<>]/;
/** The separators that end a value. */
const VALUE_ENDS = new Set([',', ';', '+']);
/** Characters a value holds only escaped. */
const UNESCAPED_REFUSED = new Set(['"', '<', '>']);
/** Characters escaped wherever they appear in a written value. */
const ALWAYS_ESCAPED = new Set(['\\', '"', '+', ',', ';', '<', '>', '=']);
/** The base 16 digits of an escaped byte. */
const HEX_RADIX = 16;
/** Characters in an escaped byte's hex digits. */
const HEX_PAIR_LENGTH = 2;
/** The NUL character, written escaped as `\00`. */
const NUL = '\u0000';
/** The fewest labels a host has for its first to be dropped from the derived base: `auth.home.lan`. */
const LABELS_WITH_HOST = 3;
/** The base DN derived from an issuer whose host is an IP address. */
const FALLBACK_BASE_DN = 'dc=heautou';

/**
 * Reads one value from `text` at `start`, up to the next unescaped `,`, `;` or `+`.
 *
 * @param text - The whole name.
 * @param start - Where the value starts, after the `=`.
 * @returns The value, unescaped, and the offset of the character that ended it.
 * @throws DnError for a bad escape or an unescaped `"`, `<` or `>`.
 */
function readValue(text: string, start: number): { value: string; end: number } {
  // The value's bytes, as runs of plain text and escaped bytes.
  const parts: Buffer[] = [];
  let index = start;
  while (text[index] === ' ') {
    index += 1;
  }
  const special = new RegExp(SPECIAL_CHARS.source, 'g');
  for (;;) {
    special.lastIndex = index;
    const found = special.exec(text);
    const stop = found === null ? text.length : found.index;
    const char = found?.[0];
    const isEnd = char === undefined || VALUE_ENDS.has(char);
    if (isEnd) {
      // Unescaped spaces at the end are not part of the value.
      let kept = stop;
      while (kept > index && text[kept - 1] === ' ') {
        kept -= 1;
      }
      parts.push(Buffer.from(text.slice(index, kept), 'utf8'));
      return { value: Buffer.concat(parts).toString('utf8'), end: stop };
    }
    parts.push(Buffer.from(text.slice(index, stop), 'utf8'));
    if (UNESCAPED_REFUSED.has(char)) {
      throw new DnError(`"${char}" must be escaped in a value`);
    }
    const pair = text.slice(stop + 1, stop + 1 + HEX_PAIR_LENGTH);
    if (HEX_PAIR.test(pair)) {
      parts.push(Buffer.from([Number.parseInt(pair, HEX_RADIX)]));
      index = stop + 1 + HEX_PAIR_LENGTH;
      continue;
    }
    const escaped = text[stop + 1];
    if (escaped === undefined) {
      throw new DnError('a name ends with a lone "\\"');
    }
    parts.push(Buffer.from(escaped, 'utf8'));
    index = stop + HEX_PAIR_LENGTH;
  }
}

/**
 * Parses a distinguished name.
 *
 * @param text - The name, such as `uid=ada, ou=people, dc=home, dc=lan`. Spaces around `=`, `,` and `+` are ignored.
 * @returns Its components, most specific first. An empty or blank name is the root's, with none.
 * @throws DnError when it is not RFC 4514 syntax.
 */
export function parseDn(text: string): Dn {
  const rdns: Rdn[] = [];
  if (text.trim() === '') {
    return rdns;
  }
  let avas: Ava[] = [];
  let index = 0;
  while (index <= text.length) {
    const equals = text.indexOf('=', index);
    if (equals === -1) {
      throw new DnError(`"${text.slice(index).trim()}" has no "="`);
    }
    const type = text.slice(index, equals).trim();
    const isType = TYPE_PATTERN.test(type);
    if (!isType) {
      throw new DnError(`"${type}" is not an attribute type`);
    }
    const { value, end } = readValue(text, equals + 1);
    avas.push({ type, value });
    const separator = text[end];
    if (separator !== '+') {
      rdns.push(avas);
      avas = [];
    }
    if (separator === undefined) {
      break;
    }
    index = end + 1;
  }
  return rdns;
}

/**
 * Escapes a value for writing in a name.
 *
 * @param value - The value as it is.
 * @returns The value with `\` before each special character, and `\00` for NUL.
 */
export function escapeDnValue(value: string): string {
  const chars = [...value];
  return chars
    .map((char, index) => {
      if (char === NUL) {
        return '\\00';
      }
      const isEdgeSpace = char === ' ' && (index === 0 || index === chars.length - 1);
      const isLeadingHash = char === '#' && index === 0;
      const isEscaped = ALWAYS_ESCAPED.has(char) || isEdgeSpace || isLeadingHash;
      return isEscaped ? `\\${char}` : char;
    })
    .join('');
}

/**
 * Writes a name.
 *
 * @param dn - Its components.
 * @returns The name, values escaped, with no spaces around the separators.
 */
export function formatDn(dn: Dn): string {
  return dn.map((rdn) => rdn.map(({ type, value }) => `${type}=${escapeDnValue(value)}`).join('+')).join(',');
}

/**
 * Puts a name in the one form two equal names share: types and values lower-cased and trimmed, and a component's
 * pairs in order.
 *
 * @param dn - The name.
 * @returns The name in that form.
 */
export function normalizeDn(dn: Dn): Dn {
  return dn.map((rdn) =>
    rdn
      .map(({ type, value }) => ({ type: type.toLowerCase(), value: value.trim().toLowerCase() }))
      .sort((a, b) => a.type.localeCompare(b.type) || a.value.localeCompare(b.value)),
  );
}

/**
 * Reads a name into the string two equal names share, for comparing them.
 *
 * @param text - The name.
 * @returns The normalized name written out, or null when it is not a name.
 */
export function dnKey(text: string): string | null {
  try {
    return formatDn(normalizeDn(parseDn(text)));
  } catch {
    return null;
  }
}

/**
 * Says whether two names are the same, compared normalized.
 *
 * @param a - One name.
 * @param b - The other.
 * @returns True when they are the same.
 */
export function isSameDn(a: Dn, b: Dn): boolean {
  return formatDn(normalizeDn(a)) === formatDn(normalizeDn(b));
}

/**
 * Says whether a name is a base or below it.
 *
 * @param dn - The name.
 * @param base - The base. The root's empty name holds every name.
 * @returns True when the base's components end the name's, compared normalized.
 */
export function isUnder(dn: Dn, base: Dn): boolean {
  if (base.length > dn.length) {
    return false;
  }
  return isSameDn(dn.slice(dn.length - base.length), base);
}

/**
 * Derives the directory's base from the issuer's host: `auth.home.lan` is `dc=home,dc=lan`, `home.lan` is
 * `dc=home,dc=lan` and `localhost` is `dc=localhost`. An IP address gives `dc=heautou`.
 *
 * @param issuer - The provider's issuer URL.
 * @returns The base DN.
 */
export function deriveBaseDn(issuer: string): string {
  const host = new URL(issuer).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(host) !== 0) {
    return FALLBACK_BASE_DN;
  }
  const labels = host.split('.').filter((label) => label !== '');
  const kept = labels.length >= LABELS_WITH_HOST ? labels.slice(1) : labels;
  return formatDn(kept.map((label) => [{ type: 'dc', value: label }]));
}
