// Search filters (RFC 4511, section 4.5.1.7) and how an entry is matched against one.
import { dnKey } from './dn.ts';

/** The kinds of filter. */
export const FilterKind = {
  And: 'and',
  Or: 'or',
  Not: 'not',
  Equality: 'equality',
  Substrings: 'substrings',
  GreaterOrEqual: 'greaterOrEqual',
  LessOrEqual: 'lessOrEqual',
  Present: 'present',
  Approx: 'approx',
  /** An extensible match, which this directory matches nothing with. */
  Extensible: 'extensible',
} as const;
export type FilterKind = (typeof FilterKind)[keyof typeof FilterKind];

/** A filter compares one attribute with one value. */
interface Comparison {
  kind:
    | typeof FilterKind.Equality
    | typeof FilterKind.GreaterOrEqual
    | typeof FilterKind.LessOrEqual
    | typeof FilterKind.Approx;
  attribute: string;
  value: string;
}

/** A search filter. */
export type Filter =
  | { kind: typeof FilterKind.And | typeof FilterKind.Or; filters: Filter[] }
  | { kind: typeof FilterKind.Not; filter: Filter }
  | Comparison
  | {
      kind: typeof FilterKind.Substrings;
      attribute: string;
      /** What the value starts with, or null for anything. */
      initial: string | null;
      /** What the value holds after `initial`, in order. */
      any: string[];
      /** What the value ends with, or null for anything. */
      final: string | null;
    }
  | { kind: typeof FilterKind.Present; attribute: string }
  | { kind: typeof FilterKind.Extensible };

/** An entry's attributes: each name holds one or more values. */
export type Attributes = Readonly<Record<string, readonly string[]>>;

/** Attributes whose values are names, compared as names rather than as text. */
const DN_ATTRIBUTES = new Set(['member', 'memberof']);
/** Attributes whose values are integers, ordered as numbers rather than as text. */
const INTEGER_ATTRIBUTES = new Set(['uidnumber', 'gidnumber']);
/** An integer as a filter writes it. */
const INTEGER = /^-?\d+$/;

/**
 * Reads an attribute's values, matching its name in any case and ignoring options such as `;lang-en`.
 *
 * @param attributes - The entry's attributes.
 * @param name - The attribute asked for.
 * @returns Its values, or null when the entry has none.
 */
export function valuesOf(attributes: Attributes, name: string): readonly string[] | null {
  const wanted = name.split(';')[0]?.toLowerCase() ?? '';
  for (const [key, values] of Object.entries(attributes)) {
    if (key.toLowerCase() === wanted) {
      return values;
    }
  }
  return null;
}

/**
 * Says whether a value matches a substrings filter's parts, in order and without overlapping.
 *
 * @param value - The value, lower-cased.
 * @param filter - The parts, compared lower-cased.
 * @returns True when it matches.
 */
function matchesSubstrings(value: string, filter: Extract<Filter, { kind: typeof FilterKind.Substrings }>): boolean {
  const initial = filter.initial?.toLowerCase() ?? '';
  const final = filter.final?.toLowerCase() ?? '';
  const hasInitial = value.startsWith(initial);
  if (!hasInitial) {
    return false;
  }
  let position = initial.length;
  for (const part of filter.any) {
    const lowered = part.toLowerCase();
    const found = value.indexOf(lowered, position);
    if (found === -1) {
      return false;
    }
    position = found + lowered.length;
  }
  return value.length - final.length >= position && value.endsWith(final);
}

/** Each name comparison's value as a key, read once per filter. Null when it is not a name. */
const askedKeys = new WeakMap<Comparison, string | null>();
/** Each entry's name values as keys, read once per entry. */
const valueKeys = new WeakMap<readonly string[], ReadonlySet<string>>();

/**
 * Reads the key a name comparison asks for, once per comparison.
 *
 * @param filter - The comparison, on `member` or `memberOf`.
 * @returns The value's key, or null when it is not a name.
 */
function askedKeyOf(filter: Comparison): string | null {
  const known = askedKeys.get(filter);
  if (known !== undefined) {
    return known;
  }
  const key = dnKey(filter.value);
  askedKeys.set(filter, key);
  return key;
}

/**
 * Reads the keys of an entry's name values, once per entry.
 *
 * @param values - The entry's `member` or `memberOf` values.
 * @returns Their keys, leaving out values that are not names.
 */
function keysOf(values: readonly string[]): ReadonlySet<string> {
  const known = valueKeys.get(values);
  if (known !== undefined) {
    return known;
  }
  const keys = new Set(values.map(dnKey).filter((key): key is string => key !== null));
  valueKeys.set(values, keys);
  return keys;
}

/**
 * Says whether an entry has the value a comparison asks for: names compared as names, anything else in any case.
 *
 * @param filter - The equality or approximate comparison.
 * @param attributes - The entry's attributes.
 * @returns True when one of its values is equal.
 */
function hasEqual(filter: Comparison, attributes: Attributes): boolean {
  const attribute = filter.attribute.toLowerCase();
  const values = valuesOf(attributes, attribute) ?? [];
  if (DN_ATTRIBUTES.has(attribute)) {
    const asked = askedKeyOf(filter);
    return asked !== null && keysOf(values).has(asked);
  }
  const asked = filter.value.toLowerCase();
  return values.some((value) => value.toLowerCase() === asked);
}

/**
 * Orders an entry's value against the one an ordering filter asks for: integers as numbers, anything else as text in
 * any case.
 *
 * @param attribute - The attribute.
 * @param value - The entry's value.
 * @param asked - The filter's value.
 * @returns Below zero when the value sorts first, zero when equal, above zero when it sorts after.
 */
function compareValues(attribute: string, value: string, asked: string): number {
  const isInteger = INTEGER_ATTRIBUTES.has(attribute.toLowerCase()) && INTEGER.test(value) && INTEGER.test(asked);
  if (isInteger) {
    return Number(value) - Number(asked);
  }
  const [left, right] = [value.toLowerCase(), asked.toLowerCase()];
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/**
 * Says whether an entry matches a filter. An attribute the entry doesn't have matches nothing, so `not` of it matches.
 *
 * @param filter - The filter.
 * @param attributes - The entry's attributes.
 * @returns True when it matches.
 */
export function matchesFilter(filter: Filter, attributes: Attributes): boolean {
  switch (filter.kind) {
    case FilterKind.And:
      return filter.filters.every((inner) => matchesFilter(inner, attributes));
    case FilterKind.Or:
      return filter.filters.some((inner) => matchesFilter(inner, attributes));
    case FilterKind.Not:
      return !matchesFilter(filter.filter, attributes);
    case FilterKind.Extensible:
      return false;
    case FilterKind.Present:
      return (valuesOf(attributes, filter.attribute)?.length ?? 0) > 0;
    case FilterKind.Substrings:
      return (valuesOf(attributes, filter.attribute) ?? []).some((value) =>
        matchesSubstrings(value.toLowerCase(), filter),
      );
    case FilterKind.Equality:
    case FilterKind.Approx:
      return hasEqual(filter, attributes);
    case FilterKind.GreaterOrEqual:
      return (valuesOf(attributes, filter.attribute) ?? []).some(
        (value) => compareValues(filter.attribute, value, filter.value) >= 0,
      );
    case FilterKind.LessOrEqual:
      return (valuesOf(attributes, filter.attribute) ?? []).some(
        (value) => compareValues(filter.attribute, value, filter.value) <= 0,
      );
  }
}
