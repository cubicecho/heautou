import {
  BerError,
  BerTag,
  childrenOf,
  encodeBoolean,
  encodeConstructed,
  encodeInteger,
  encodeString,
  readBoolean,
  readElement,
  readHeader,
  readInteger,
  readString,
} from '../../server/ldap/ber.ts';

/** A value long enough to need a two-byte length. */
const LONG_TEXT = 'x'.repeat(300);

/**
 * Reads the one element a buffer holds.
 *
 * @param bytes - The element.
 * @returns It.
 */
function only(bytes: Buffer) {
  const read = readElement(bytes, 0);
  if (read === null) {
    throw new Error('the element is incomplete');
  }
  expect(read.next).toBe(bytes.length);
  return read.element;
}

describe('BER', () => {
  it.each([0, 1, 127, 128, 255, 256, 65_535, 2_147_483_647])('round-trips the integer %i', (value) => {
    expect(readInteger(only(encodeInteger(BerTag.Integer, value)))).toBe(value);
  });

  it('writes a leading zero for an integer whose high bit is set, and reads a negative one', () => {
    expect(encodeInteger(BerTag.Integer, 128)).toEqual(Buffer.from([0x02, 0x02, 0x00, 0x80]));
    expect(readInteger(only(Buffer.from([0x02, 0x01, 0xff])))).toBe(-1);
  });

  it('round-trips strings and booleans', () => {
    expect(readString(only(encodeString(BerTag.OctetString, 'Ådå')))).toBe('Ådå');
    expect(readBoolean(only(encodeBoolean(true)))).toBe(true);
    expect(readBoolean(only(encodeBoolean(false)))).toBe(false);
  });

  it('writes and reads a long length', () => {
    const encoded = encodeString(BerTag.OctetString, LONG_TEXT);
    expect(encoded.subarray(0, 4)).toEqual(Buffer.from([0x04, 0x82, 0x01, 0x2c]));
    expect(readString(only(encoded))).toBe(LONG_TEXT);
  });

  it('reads the children of a constructed element', () => {
    const sequence = encodeConstructed(BerTag.Sequence, [
      encodeInteger(BerTag.Integer, 7),
      encodeString(BerTag.OctetString, LONG_TEXT),
    ]);
    const [first, second] = childrenOf(only(sequence));
    expect(first && readInteger(first)).toBe(7);
    expect(second && readString(second)).toBe(LONG_TEXT);
  });

  it('waits for the rest of an element that has not all arrived', () => {
    const encoded = encodeString(BerTag.OctetString, LONG_TEXT);
    expect(readHeader(encoded.subarray(0, 3), 0)).toBeNull();
    expect(readHeader(encoded.subarray(0, 4), 0)).toEqual({ tag: BerTag.OctetString, length: 300, valueStart: 4 });
    expect(readElement(encoded.subarray(0, 10), 0)).toBeNull();
  });

  it('refuses indefinite lengths, multi-byte tags and children that overrun their parent', () => {
    expect(() => readElement(Buffer.from([0x30, 0x80, 0x00, 0x00]), 0)).toThrow(BerError);
    expect(() => readElement(Buffer.from([0x1f, 0x01, 0x00]), 0)).toThrow(BerError);
    expect(() => childrenOf(only(Buffer.from([0x30, 0x02, 0x04, 0x05])))).toThrow(BerError);
  });
});
