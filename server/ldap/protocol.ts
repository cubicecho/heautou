// LDAPv3 messages (RFC 4511): the requests a read-only directory reads, and the responses it writes.

import type { LdapSettings } from '../core/defaults.ts';
import {
  type BerElement,
  BerError,
  BerTag,
  childrenOf,
  encodeConstructed,
  encodeInteger,
  encodeString,
  readBoolean,
  readInteger,
  readString,
} from './ber.ts';
import { type Filter, FilterKind } from './filter.ts';

/** The application tags of the protocol operations. */
export const LdapOp = {
  BindRequest: 0x60,
  BindResponse: 0x61,
  UnbindRequest: 0x42,
  SearchRequest: 0x63,
  SearchResultEntry: 0x64,
  SearchResultDone: 0x65,
  ModifyRequest: 0x66,
  ModifyResponse: 0x67,
  AddRequest: 0x68,
  AddResponse: 0x69,
  DelRequest: 0x4a,
  DelResponse: 0x6b,
  ModifyDnRequest: 0x6c,
  ModifyDnResponse: 0x6d,
  CompareRequest: 0x6e,
  CompareResponse: 0x6f,
  AbandonRequest: 0x50,
  ExtendedRequest: 0x77,
  ExtendedResponse: 0x78,
} as const;
export type LdapOp = (typeof LdapOp)[keyof typeof LdapOp];

/** The result codes this directory answers with (RFC 4511, appendix A). */
export const ResultCode = {
  Success: 0,
  OperationsError: 1,
  ProtocolError: 2,
  SizeLimitExceeded: 4,
  AuthMethodNotSupported: 7,
  NoSuchObject: 32,
  InvalidDnSyntax: 34,
  InvalidCredentials: 49,
  InsufficientAccessRights: 50,
  Busy: 51,
  UnwillingToPerform: 53,
} as const;
export type ResultCode = (typeof ResultCode)[keyof typeof ResultCode];

/** How far below its base a search looks. */
export const SearchScope = {
  /** The base alone. */
  Base: 0,
  /** The base's children. */
  One: 1,
  /** The base and everything below it. */
  Sub: 2,
} as const;
export type SearchScope = (typeof SearchScope)[keyof typeof SearchScope];

/** The extended operations' names. */
export const ExtendedOid = {
  /** "Who am I?" (RFC 4532). */
  WhoAmI: '1.3.6.1.4.1.4203.1.11.3',
  /** StartTLS (RFC 4511, section 4.14), which this directory does not offer. */
  StartTls: '1.3.6.1.4.1.1466.20037',
} as const;

/** The kinds of request a client sends. */
export const RequestKind = {
  Bind: 'bind',
  Unbind: 'unbind',
  Search: 'search',
  Abandon: 'abandon',
  Extended: 'extended',
  /** Add, modify, delete, modify DN or compare: refused by this read-only directory. */
  Write: 'write',
} as const;
export type RequestKind = (typeof RequestKind)[keyof typeof RequestKind];

/** How a bind proves who it is. */
export const BindAuth = {
  /** A password. */
  Simple: 'simple',
  /** SASL, or any other choice, which this directory does not take. */
  Other: 'other',
} as const;
export type BindAuth = (typeof BindAuth)[keyof typeof BindAuth];

/** How large a request may be, past the size of its message. One past a limit is refused as malformed. */
export type RequestLimits = Pick<LdapSettings, 'maxFilterDepth' | 'maxFilterNodes' | 'maxDnBytes' | 'maxValueBytes'>;

/** A search, as the client asked for it. */
export interface SearchRequest {
  kind: typeof RequestKind.Search;
  messageId: number;
  base: string;
  scope: number;
  /** Most entries the client wants; 0 for no limit of its own. */
  sizeLimit: number;
  /** Whether to send attribute names without their values. */
  typesOnly: boolean;
  filter: Filter;
  /** The attributes to send; empty for every one. */
  attributes: string[];
}

/** A request a client sent. */
export type LdapRequest =
  | {
      kind: typeof RequestKind.Bind;
      messageId: number;
      version: number;
      name: string;
      auth: { kind: typeof BindAuth.Simple; password: string } | { kind: typeof BindAuth.Other };
    }
  | { kind: typeof RequestKind.Unbind; messageId: number }
  | SearchRequest
  | { kind: typeof RequestKind.Abandon; messageId: number }
  | { kind: typeof RequestKind.Extended; messageId: number; name: string }
  | { kind: typeof RequestKind.Write; messageId: number; responseOp: LdapOp };

/** The response to each write request, which this directory refuses. */
const WRITE_RESPONSES: ReadonlyMap<number, LdapOp> = new Map<number, LdapOp>([
  [LdapOp.ModifyRequest, LdapOp.ModifyResponse],
  [LdapOp.AddRequest, LdapOp.AddResponse],
  [LdapOp.DelRequest, LdapOp.DelResponse],
  [LdapOp.ModifyDnRequest, LdapOp.ModifyDnResponse],
  [LdapOp.CompareRequest, LdapOp.CompareResponse],
]);

/** Context tags inside requests and responses. */
const ContextTag = {
  /** A simple bind's password. */
  SimplePassword: 0x80,
  /** An extended request's name. */
  ExtendedName: 0x80,
  /** A substrings filter's parts. */
  SubstringInitial: 0x80,
  SubstringAny: 0x81,
  SubstringFinal: 0x82,
  /** An extended response's value. */
  ExtendedResponseValue: 0x8b,
} as const;

/** The largest message ID a client may send (RFC 4511, section 4.1.1). */
const MAX_MESSAGE_ID = 2_147_483_647;

/** Tags are written in hex in errors. */
const HEX_RADIX = 16;

/** Where each field of a SearchRequest is. */
const SearchField = {
  Base: 0,
  Scope: 1,
  SizeLimit: 3,
  TypesOnly: 5,
  Filter: 6,
  Attributes: 7,
} as const;

/** The filter choices' tags. */
const FilterTag = {
  And: 0xa0,
  Or: 0xa1,
  Not: 0xa2,
  Equality: 0xa3,
  Substrings: 0xa4,
  GreaterOrEqual: 0xa5,
  LessOrEqual: 0xa6,
  Present: 0x87,
  Approx: 0xa8,
  Extensible: 0xa9,
} as const;

/** The filters that compare an attribute with a value, by tag. */
const COMPARISON_KINDS: ReadonlyMap<number, Extract<Filter, { value: string }>['kind']> = new Map<
  number,
  Extract<Filter, { value: string }>['kind']
>([
  [FilterTag.Equality, FilterKind.Equality],
  [FilterTag.GreaterOrEqual, FilterKind.GreaterOrEqual],
  [FilterTag.LessOrEqual, FilterKind.LessOrEqual],
  [FilterTag.Approx, FilterKind.Approx],
]);

/**
 * Reads the child at `index`, which the message's syntax requires.
 *
 * @param children - The children.
 * @param index - Which one.
 * @param tag - The tag it must have, or null for any.
 * @returns The child.
 * @throws BerError when it is missing or has another tag.
 */
function childAt(children: readonly BerElement[], index: number, tag: number | null = null): BerElement {
  const child = children[index];
  if (child === undefined) {
    throw new BerError(`a request is missing its element ${index}`);
  }
  if (tag !== null && child.tag !== tag) {
    throw new BerError(`element ${index} has tag 0x${child.tag.toString(HEX_RADIX)}, not 0x${tag.toString(HEX_RADIX)}`);
  }
  return child;
}

/**
 * Reads an OCTET STRING value as UTF-8, refusing one longer than a limit.
 *
 * @param element - The element, whatever its tag.
 * @param maxBytes - The most bytes it may take.
 * @param what - What it is, for the error.
 * @returns The text.
 * @throws BerError when it is longer.
 */
function readLimited(element: BerElement, maxBytes: number, what: string): string {
  if (element.value.length > maxBytes) {
    throw new BerError(`${what} is longer than ${maxBytes} bytes`);
  }
  return readString(element);
}

/** How many more parts the filter being read may have. */
export interface FilterBudget {
  nodesLeft: number;
}

/**
 * Reads a filter.
 *
 * @param element - The filter's element.
 * @param depth - How many `and`, `or` and `not` it is inside.
 * @param limits - How deep it may nest and how long its values may be.
 * @param budget - How many more parts it may have; each part read takes one.
 * @returns The filter.
 * @throws BerError when it is malformed, nests too deeply, has too many parts, a value that is too long, or is not a
 * filter choice.
 */
export function decodeFilter(element: BerElement, depth: number, limits: RequestLimits, budget: FilterBudget): Filter {
  if (depth > limits.maxFilterDepth) {
    throw new BerError(`a filter nests deeper than ${limits.maxFilterDepth}`);
  }
  budget.nodesLeft -= 1;
  if (budget.nodesLeft < 0) {
    throw new BerError(`a filter has more than ${limits.maxFilterNodes} parts`);
  }
  const text = (child: BerElement): string => readLimited(child, limits.maxValueBytes, 'a filter value');
  const comparison = COMPARISON_KINDS.get(element.tag);
  if (comparison !== undefined) {
    const children = childrenOf(element);
    return {
      kind: comparison,
      attribute: text(childAt(children, 0, BerTag.OctetString)),
      value: text(childAt(children, 1, BerTag.OctetString)),
    };
  }
  switch (element.tag) {
    case FilterTag.And:
    case FilterTag.Or:
      return {
        kind: element.tag === FilterTag.And ? FilterKind.And : FilterKind.Or,
        filters: childrenOf(element).map((child) => decodeFilter(child, depth + 1, limits, budget)),
      };
    case FilterTag.Not:
      return { kind: FilterKind.Not, filter: decodeFilter(childAt(childrenOf(element), 0), depth + 1, limits, budget) };
    case FilterTag.Present:
      return { kind: FilterKind.Present, attribute: text(element) };
    case FilterTag.Extensible:
      return { kind: FilterKind.Extensible };
    case FilterTag.Substrings:
      return decodeSubstrings(element, text);
    default:
      throw new BerError(`0x${element.tag.toString(HEX_RADIX)} is not a filter`);
  }
}

/**
 * Reads a substrings filter.
 *
 * @param element - The filter's element.
 * @param text - Reads one of its strings, within the value limit.
 * @returns The filter.
 * @throws BerError when its parts are malformed.
 */
function decodeSubstrings(element: BerElement, text: (child: BerElement) => string): Filter {
  const children = childrenOf(element);
  let initial: string | null = null;
  let final: string | null = null;
  const any: string[] = [];
  for (const part of childrenOf(childAt(children, 1, BerTag.Sequence))) {
    if (part.tag === ContextTag.SubstringInitial) {
      initial = text(part);
    } else if (part.tag === ContextTag.SubstringAny) {
      any.push(text(part));
    } else if (part.tag === ContextTag.SubstringFinal) {
      final = text(part);
    } else {
      throw new BerError('a substrings filter has a part that is not initial, any or final');
    }
  }
  return {
    kind: FilterKind.Substrings,
    attribute: text(childAt(children, 0, BerTag.OctetString)),
    initial,
    any,
    final,
  };
}

/**
 * Reads one LDAPMessage.
 *
 * @param message - The message's element: a SEQUENCE of the message ID, the operation and, unread, its controls.
 * @param limits - How long its names and values may be, and how large a search filter.
 * @returns The request.
 * @throws BerError when it is malformed, past a limit or not an operation a client sends.
 */
export function decodeRequest(message: BerElement, limits: RequestLimits): LdapRequest {
  if (message.tag !== BerTag.Sequence) {
    throw new BerError('a message is not a SEQUENCE');
  }
  const parts = childrenOf(message);
  const messageId = readInteger(childAt(parts, 0, BerTag.Integer));
  const isOutOfRange = messageId < 0 || messageId > MAX_MESSAGE_ID;
  if (isOutOfRange) {
    throw new BerError(`the message ID ${messageId} is not 0 to ${MAX_MESSAGE_ID}`);
  }
  const op = childAt(parts, 1);
  const responseOp = WRITE_RESPONSES.get(op.tag);
  if (responseOp !== undefined) {
    return { kind: RequestKind.Write, messageId, responseOp };
  }
  switch (op.tag) {
    case LdapOp.BindRequest: {
      const children = childrenOf(op);
      const auth = childAt(children, 2);
      return {
        kind: RequestKind.Bind,
        messageId,
        version: readInteger(childAt(children, 0, BerTag.Integer)),
        name: readLimited(childAt(children, 1, BerTag.OctetString), limits.maxDnBytes, 'a bind name'),
        auth:
          auth.tag === ContextTag.SimplePassword
            ? { kind: BindAuth.Simple, password: readString(auth) }
            : { kind: BindAuth.Other },
      };
    }
    case LdapOp.UnbindRequest:
      return { kind: RequestKind.Unbind, messageId };
    case LdapOp.AbandonRequest:
      return { kind: RequestKind.Abandon, messageId };
    case LdapOp.ExtendedRequest:
      return {
        kind: RequestKind.Extended,
        messageId,
        name: readString(childAt(childrenOf(op), 0, ContextTag.ExtendedName)),
      };
    case LdapOp.SearchRequest:
      return decodeSearch(messageId, op, limits);
    default:
      throw new BerError(`0x${op.tag.toString(HEX_RADIX)} is not a request`);
  }
}

/**
 * Reads a SearchRequest.
 *
 * @param messageId - The message's ID.
 * @param op - The operation's element.
 * @param limits - How long its base and values may be, and how large its filter.
 * @returns The search.
 * @throws BerError when it is malformed or past a limit.
 */
function decodeSearch(messageId: number, op: BerElement, limits: RequestLimits): SearchRequest {
  const children = childrenOf(op);
  const budget: FilterBudget = { nodesLeft: limits.maxFilterNodes };
  return {
    kind: RequestKind.Search,
    messageId,
    base: readLimited(childAt(children, SearchField.Base, BerTag.OctetString), limits.maxDnBytes, 'a search base'),
    scope: readInteger(childAt(children, SearchField.Scope, BerTag.Enumerated)),
    sizeLimit: readInteger(childAt(children, SearchField.SizeLimit, BerTag.Integer)),
    typesOnly: readBoolean(childAt(children, SearchField.TypesOnly, BerTag.Boolean)),
    filter: decodeFilter(childAt(children, SearchField.Filter), 0, limits, budget),
    attributes: childrenOf(childAt(children, SearchField.Attributes, BerTag.Sequence)).map((attribute) =>
      readLimited(attribute, limits.maxValueBytes, 'an attribute name'),
    ),
  };
}

/**
 * Wraps a response operation in an LDAPMessage.
 *
 * @param messageId - The request's message ID.
 * @param op - The encoded operation.
 * @returns The message.
 */
function encodeMessage(messageId: number, op: Buffer): Buffer {
  return encodeConstructed(BerTag.Sequence, [encodeInteger(BerTag.Integer, messageId), op]);
}

/**
 * Encodes a response that is an LDAPResult: a bind, search done, write or extended response.
 *
 * @param messageId - The request's message ID.
 * @param op - The response's tag.
 * @param code - The result.
 * @param [diagnostic] - A sentence for a person, or empty.
 * @param [extra] - Encoded fields after the result's own, such as an extended response's value.
 * @returns The message.
 */
export function encodeResult(
  messageId: number,
  op: LdapOp,
  code: ResultCode,
  diagnostic = '',
  extra: readonly Buffer[] = [],
): Buffer {
  return encodeMessage(
    messageId,
    encodeConstructed(op, [
      encodeInteger(BerTag.Enumerated, code),
      encodeString(BerTag.OctetString, ''),
      encodeString(BerTag.OctetString, diagnostic),
      ...extra,
    ]),
  );
}

/**
 * Encodes an ExtendedResponse.
 *
 * @param messageId - The request's message ID.
 * @param code - The result.
 * @param value - The response value, or null for none.
 * @param [diagnostic] - A sentence for a person, or empty.
 * @returns The message.
 */
export function encodeExtendedResponse(
  messageId: number,
  code: ResultCode,
  value: string | null,
  diagnostic = '',
): Buffer {
  const extra = value === null ? [] : [encodeString(ContextTag.ExtendedResponseValue, value)];
  return encodeResult(messageId, LdapOp.ExtendedResponse, code, diagnostic, extra);
}

/** One attribute of an entry as it is sent: its name and the values sent with it. */
export type SentAttribute = readonly [name: string, values: readonly string[]];

/**
 * Encodes a SearchResultEntry.
 *
 * @param messageId - The search's message ID.
 * @param dn - The entry's name.
 * @param attributes - The attributes to send; empty values for a types-only search.
 * @returns The message.
 */
export function encodeSearchEntry(messageId: number, dn: string, attributes: readonly SentAttribute[]): Buffer {
  return encodeMessage(
    messageId,
    encodeConstructed(LdapOp.SearchResultEntry, [
      encodeString(BerTag.OctetString, dn),
      encodeConstructed(
        BerTag.Sequence,
        attributes.map(([name, values]) =>
          encodeConstructed(BerTag.Sequence, [
            encodeString(BerTag.OctetString, name),
            encodeConstructed(
              BerTag.Set,
              values.map((value) => encodeString(BerTag.OctetString, value)),
            ),
          ]),
        ),
      ),
    ]),
  );
}
