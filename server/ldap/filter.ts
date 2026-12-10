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
  if (hasInitial === false) {
    return false;
  }
  let position = initial.length;
  for (const part of filter.any) {
    const found = value.indexOf(part.toLowerCase(), position);
    if (found === -1) {
      return false;
    }
    position = found + part.length;
  }
  return value.length - final.length >= position && value.endsWith(final);
}

/**
 * Says whether one value equals the one a filter asks for: names compared as names, anything else in any case.
 *
 * @param attribute - The attribute, lower-cased.
 * @param value - The entry's value.
 * @param asked - The filter's value.
 * @returns True when they are equal.
 */
function isEqual(attribute: string, value: string, asked: string): boolean {
  if (DN_ATTRIBUTES.has(attribute)) {
    const askedKey = dnKey(asked);
    return askedKey !== null && dnKey(value) === askedKey;
  }
  return value.toLowerCase() === asked.toLowerCase();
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
    case FilterKind.Approx: {
      const attribute = filter.attribute.toLowerCase();
      return (valuesOf(attributes, attribute) ?? []).some((value) => isEqual(attribute, value, filter.value));
    }
    case FilterKind.GreaterOrEqual:
      return (valuesOf(attributes, filter.attribute) ?? []).some(
        (value) => value.toLowerCase() >= filter.value.toLowerCase(),
      );
    case FilterKind.LessOrEqual:
      return (valuesOf(attributes, filter.attribute) ?? []).some(
        (value) => value.toLowerCase() <= filter.value.toLowerCase(),
      );
  }
}
