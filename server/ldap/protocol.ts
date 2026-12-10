// LDAPv3 messages (RFC 4511): the requests a read-only directory reads, and the responses it writes.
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
 * Reads a filter.
 *
 * @param element - The filter's element.
 * @param depth - How many `and`, `or` and `not` it is inside.
 * @param maxDepth - How deep they may nest.
 * @returns The filter.
 * @throws BerError when it is malformed, nests too deeply or is not a filter choice.
 */
export function decodeFilter(element: BerElement, depth: number, maxDepth: number): Filter {
  if (depth > maxDepth) {
    throw new BerError(`a filter nests deeper than ${maxDepth}`);
  }
  const comparison = COMPARISON_KINDS.get(element.tag);
  if (comparison !== undefined) {
    const children = childrenOf(element);
    return {
      kind: comparison,
      attribute: readString(childAt(children, 0, BerTag.OctetString)),
      value: readString(childAt(children, 1, BerTag.OctetString)),
    };
  }
  switch (element.tag) {
    case FilterTag.And:
    case FilterTag.Or:
      return {
        kind: element.tag === FilterTag.And ? FilterKind.And : FilterKind.Or,
        filters: childrenOf(element).map((child) => decodeFilter(child, depth + 1, maxDepth)),
      };
    case FilterTag.Not:
      return { kind: FilterKind.Not, filter: decodeFilter(childAt(childrenOf(element), 0), depth + 1, maxDepth) };
    case FilterTag.Present:
      return { kind: FilterKind.Present, attribute: readString(element) };
    case FilterTag.Extensible:
      return { kind: FilterKind.Extensible };
    case FilterTag.Substrings:
      return decodeSubstrings(element);
    default:
      throw new BerError(`0x${element.tag.toString(HEX_RADIX)} is not a filter`);
  }
}

/**
 * Reads a substrings filter.
 *
 * @param element - The filter's element.
 * @returns The filter.
 * @throws BerError when its parts are malformed.
 */
function decodeSubstrings(element: BerElement): Filter {
  const children = childrenOf(element);
  let initial: string | null = null;
  let final: string | null = null;
  const any: string[] = [];
  for (const part of childrenOf(childAt(children, 1, BerTag.Sequence))) {
    if (part.tag === ContextTag.SubstringInitial) {
      initial = readString(part);
    } else if (part.tag === ContextTag.SubstringAny) {
      any.push(readString(part));
    } else if (part.tag === ContextTag.SubstringFinal) {
      final = readString(part);
    } else {
      throw new BerError('a substrings filter has a part that is not initial, any or final');
    }
  }
  return {
    kind: FilterKind.Substrings,
    attribute: readString(childAt(children, 0, BerTag.OctetString)),
    initial,
    any,
    final,
  };
}

/**
 * Reads one LDAPMessage.
 *
 * @param message - The message's element: a SEQUENCE of the message ID, the operation and, unread, its controls.
 * @param maxFilterDepth - How deep a search filter may nest.
 * @returns The request.
 * @throws BerError when it is malformed or not an operation a client sends.
 */
export function decodeRequest(message: BerElement, maxFilterDepth: number): LdapRequest {
  if (message.tag !== BerTag.Sequence) {
    throw new BerError('a message is not a SEQUENCE');
  }
  const parts = childrenOf(message);
  const messageId = readInteger(childAt(parts, 0, BerTag.Integer));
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
        name: readString(childAt(children, 1, BerTag.OctetString)),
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
      return decodeSearch(messageId, op, maxFilterDepth);
    default:
      throw new BerError(`0x${op.tag.toString(HEX_RADIX)} is not a request`);
  }
}

/**
 * Reads a SearchRequest.
 *
 * @param messageId - The message's ID.
 * @param op - The operation's element.
 * @param maxFilterDepth - How deep its filter may nest.
 * @returns The search.
 * @throws BerError when it is malformed.
 */
function decodeSearch(messageId: number, op: BerElement, maxFilterDepth: number): SearchRequest {
  const children = childrenOf(op);
  return {
    kind: RequestKind.Search,
    messageId,
    base: readString(childAt(children, SearchField.Base, BerTag.OctetString)),
    scope: readInteger(childAt(children, SearchField.Scope, BerTag.Enumerated)),
    sizeLimit: readInteger(childAt(children, SearchField.SizeLimit, BerTag.Integer)),
    typesOnly: readBoolean(childAt(children, SearchField.TypesOnly, BerTag.Boolean)),
    filter: decodeFilter(childAt(children, SearchField.Filter), 0, maxFilterDepth),
    attributes: childrenOf(childAt(children, SearchField.Attributes, BerTag.Sequence)).map(readString),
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
