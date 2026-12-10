// The subset of ASN.1 BER that LDAPv3 messages use (RFC 4511, section 5.1): single-byte tags, definite lengths.

/** The universal tags LDAP uses. Context and application tags are built from the class bits below. */
export const BerTag = {
  Boolean: 0x01,
  Integer: 0x02,
  OctetString: 0x04,
  Null: 0x05,
  Enumerated: 0x0a,
  Sequence: 0x30,
  Set: 0x31,
} as const;
export type BerTag = (typeof BerTag)[keyof typeof BerTag];

/** The class and form bits of a tag, ORed with its number. */
export const TagClass = {
  Application: 0x40,
  Context: 0x80,
  Constructed: 0x20,
} as const;

/** The low five bits of a tag that hold its number; all of them set means a multi-byte tag. */
const TAG_NUMBER_MASK = 0x1f;
/** A length byte with this bit set says how many bytes the length takes. */
const LONG_LENGTH = 0x80;
/** Most bytes a length may take: four is lengths up to 4 GiB. */
const MAX_LENGTH_BYTES = 4;
/** Most bytes an integer may take and still be read exactly. */
const MAX_INTEGER_BYTES = 6;
/** Bits in a byte. */
const BITS_PER_BYTE = 8;
/** The largest value one byte holds. */
const BYTE_MAX = 0xff;
/** The high bit of a byte, which is the sign of a two's complement integer. */
const SIGN_BIT = 0x80;
/** A BER TRUE is any non-zero byte; this is the one DER writes. */
const BER_TRUE = 0xff;

/** A request that is not well-formed BER. The connection is closed rather than answered. */
export class BerError extends Error {
  /**
   * @param message - What is wrong with the bytes.
   */
  constructor(message: string) {
    super(message);
    this.name = 'BerError';
  }
}

/** One tag, length and value. */
export interface BerElement {
  tag: number;
  /** The value's bytes; for a constructed element, its children encoded one after another. */
  value: Buffer;
}

/** An element read from the front of a buffer, and where the next one starts. */
export interface BerRead {
  element: BerElement;
  /** The offset just past the element. */
  next: number;
}

/** An element's tag and where its value lies, read before the value has arrived. */
export interface BerHeader {
  tag: number;
  /** The value's length, in bytes. */
  length: number;
  /** The offset the value starts at. */
  valueStart: number;
}

/**
 * Reads the tag and length of the element that starts at `offset`.
 *
 * @param buffer - The bytes.
 * @param offset - Where the element starts.
 * @returns The header, or null when the buffer ends inside it.
 * @throws BerError for a multi-byte tag, an indefinite length or a length longer than four bytes.
 */
export function readHeader(buffer: Buffer, offset: number): BerHeader | null {
  const headerEnd = offset + 2;
  if (buffer.length < headerEnd) {
    return null;
  }
  const tag = buffer[offset] ?? 0;
  if ((tag & TAG_NUMBER_MASK) === TAG_NUMBER_MASK) {
    throw new BerError('multi-byte tags are not used in LDAP');
  }
  const first = buffer[offset + 1] ?? 0;
  const isShortLength = (first & LONG_LENGTH) === 0;
  if (isShortLength) {
    return { tag, length: first, valueStart: headerEnd };
  }
  const lengthBytes = first & ~LONG_LENGTH;
  if (lengthBytes === 0) {
    throw new BerError('indefinite lengths are not allowed in LDAP');
  }
  if (lengthBytes > MAX_LENGTH_BYTES) {
    throw new BerError('the length is too long');
  }
  const valueStart = headerEnd + lengthBytes;
  if (buffer.length < valueStart) {
    return null;
  }
  return { tag, length: buffer.readUIntBE(headerEnd, lengthBytes), valueStart };
}

/**
 * Reads the element that starts at `offset`.
 *
 * @param buffer - The bytes.
 * @param offset - Where the element starts.
 * @returns The element and where the next starts, or null when the buffer ends before the element does.
 * @throws BerError for a multi-byte tag, an indefinite length or a length longer than four bytes.
 */
export function readElement(buffer: Buffer, offset: number): BerRead | null {
  const header = readHeader(buffer, offset);
  if (header === null) {
    return null;
  }
  const next = header.valueStart + header.length;
  if (buffer.length < next) {
    return null;
  }
  return { element: { tag: header.tag, value: buffer.subarray(header.valueStart, next) }, next };
}

/**
 * Reads every element a constructed element holds.
 *
 * @param element - The constructed element.
 * @returns Its children, in order.
 * @throws BerError when its value is not a whole number of elements.
 */
export function childrenOf(element: BerElement): BerElement[] {
  const children: BerElement[] = [];
  let offset = 0;
  while (offset < element.value.length) {
    const read = readElement(element.value, offset);
    if (read === null) {
      throw new BerError('an element ends inside its child');
    }
    children.push(read.element);
    offset = read.next;
  }
  return children;
}

/**
 * Reads an INTEGER or ENUMERATED value.
 *
 * @param element - The element, whatever its tag.
 * @returns The number.
 * @throws BerError when it is empty or too long to read exactly.
 */
export function readInteger(element: BerElement): number {
  const { length } = element.value;
  if (length === 0 || length > MAX_INTEGER_BYTES) {
    throw new BerError('an integer must take 1 to 6 bytes');
  }
  return element.value.readIntBE(0, length);
}

/**
 * Reads an OCTET STRING value as UTF-8.
 *
 * @param element - The element, whatever its tag.
 * @returns The text.
 */
export function readString(element: BerElement): string {
  return element.value.toString('utf8');
}

/**
 * Reads a BOOLEAN value.
 *
 * @param element - The element, whatever its tag.
 * @returns Whether it is true.
 * @throws BerError when it is not one byte.
 */
export function readBoolean(element: BerElement): boolean {
  if (element.value.length !== 1) {
    throw new BerError('a boolean must take 1 byte');
  }
  return element.value[0] !== 0;
}

/**
 * Encodes a length.
 *
 * @param length - The value's length, in bytes.
 * @returns The length bytes.
 */
function encodeLength(length: number): Buffer {
  if (length < LONG_LENGTH) {
    return Buffer.from([length]);
  }
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest = Math.floor(rest / (BYTE_MAX + 1))) {
    bytes.unshift(rest & BYTE_MAX);
  }
  return Buffer.from([LONG_LENGTH | bytes.length, ...bytes]);
}

/**
 * Encodes one element.
 *
 * @param tag - Its tag.
 * @param value - Its value's bytes.
 * @returns The element.
 */
export function encodeElement(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeLength(value.length), value]);
}

/**
 * Encodes a constructed element from its children.
 *
 * @param tag - Its tag.
 * @param children - The encoded children.
 * @returns The element.
 */
export function encodeConstructed(tag: number, children: readonly Buffer[]): Buffer {
  return encodeElement(tag, Buffer.concat(children));
}

/**
 * Encodes an INTEGER or ENUMERATED in the fewest bytes.
 *
 * @param tag - `BerTag.Integer`, `BerTag.Enumerated` or a context tag.
 * @param value - A whole number from 0 to 2^31 - 1.
 * @returns The element.
 */
export function encodeInteger(tag: number, value: number): Buffer {
  const bytes: number[] = [];
  let rest = value;
  do {
    bytes.unshift(rest & BYTE_MAX);
    rest >>>= BITS_PER_BYTE;
  } while (rest > 0);
  const readsNegative = ((bytes[0] ?? 0) & SIGN_BIT) !== 0;
  if (readsNegative) {
    bytes.unshift(0);
  }
  return encodeElement(tag, Buffer.from(bytes));
}

/**
 * Encodes text as an OCTET STRING.
 *
 * @param tag - `BerTag.OctetString` or a context tag.
 * @param text - The text, written as UTF-8.
 * @returns The element.
 */
export function encodeString(tag: number, text: string): Buffer {
  return encodeElement(tag, Buffer.from(text, 'utf8'));
}

/**
 * Encodes a BOOLEAN.
 *
 * @param value - The value.
 * @returns The element.
 */
export function encodeBoolean(value: boolean): Buffer {
  return encodeElement(BerTag.Boolean, Buffer.from([value ? BER_TRUE : 0]));
}
