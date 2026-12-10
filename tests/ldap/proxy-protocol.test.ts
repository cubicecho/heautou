import { LDAP_DEFAULTS } from '../../server/core/defaults.ts';
import {
  ProxyHeaderError,
  ProxyHeaderState,
  proxySignatureIn,
  readProxyHeader,
} from '../../server/ldap/proxy-protocol.ts';
import { proxyV1, proxyV2 } from './proxy-headers.ts';

const { maxProxyHeaderBytes } = LDAP_DEFAULTS;
/** The first bytes of an LDAP message: a SEQUENCE. */
const LDAP_START = Buffer.from([0x30, 0x0c, 0x02, 0x01, 0x01]);

/**
 * Reads a header with the default size cap.
 *
 * @param bytes - The connection's bytes.
 * @returns What was read.
 */
const read = (bytes: Buffer) => readProxyHeader(bytes, maxProxyHeaderBytes);

describe('PROXY protocol headers', () => {
  it('reads version 1 for TCP4 and TCP6, leaving the LDAP bytes after it', () => {
    const v4 = proxyV1('203.0.113.7');
    expect(read(Buffer.concat([v4, LDAP_START]))).toEqual({
      state: ProxyHeaderState.Read,
      source: '203.0.113.7',
      length: v4.length,
    });
    expect(read(proxyV1('2001:db8::7'))).toMatchObject({ state: ProxyHeaderState.Read, source: '2001:db8::7' });
  });

  it('reads version 2 for TCP4 and TCP6, skipping TLVs, and LOCAL as the peer itself', () => {
    const v4 = proxyV2('203.0.113.7', Buffer.from([0x20, 0x00, 0x01, 0x01]));
    expect(read(Buffer.concat([v4, LDAP_START]))).toEqual({
      state: ProxyHeaderState.Read,
      source: '203.0.113.7',
      length: v4.length,
    });
    expect(read(proxyV2('2001:0db8:0:0:0:0:0:7'))).toMatchObject({ source: '2001:db8::7' });
    expect(read(proxyV2(null))).toEqual({ state: ProxyHeaderState.Read, source: null, length: 16 });
  });

  it('waits for the rest of a header, and says when there is none', () => {
    const v1 = proxyV1('203.0.113.7');
    const v2 = proxyV2('203.0.113.7');
    for (const partial of [v1.subarray(0, 3), v1.subarray(0, 20), v2.subarray(0, 5), v2.subarray(0, 20)]) {
      expect(read(partial)).toEqual({ state: ProxyHeaderState.Incomplete });
    }
    expect(read(LDAP_START)).toEqual({ state: ProxyHeaderState.Absent });
    expect(read(Buffer.from('GET / HTTP/1.1\r\n'))).toEqual({ state: ProxyHeaderState.Absent });
  });

  it('refuses UNKNOWN, other transports and malformed headers', () => {
    const refusals = [
      Buffer.from('PROXY UNKNOWN\r\n'),
      Buffer.from('PROXY TCP4 203.0.113.7 192.0.2.10 51234\r\n'),
      Buffer.from('PROXY TCP4 2001:db8::7 192.0.2.10 1 2\r\n'),
      Buffer.from('PROXY TCP4 203.0.113.7 192.0.2.10 70000 2\r\n'),
      Buffer.from(`PROXY TCP4 203.0.113.7 192.0.2.10 1 2 ${'x'.repeat(100)}`),
    ];
    for (const header of refusals) {
      expect(() => read(header)).toThrow(ProxyHeaderError);
    }
    const udp = proxyV2('203.0.113.7');
    udp[13] = 0x12;
    expect(() => read(udp)).toThrow(/TCP/);
    const version3 = proxyV2('203.0.113.7');
    version3[12] = 0x31;
    expect(() => read(version3)).toThrow(/version/);
    const short = proxyV2('203.0.113.7');
    short.writeUInt16BE(4, 14);
    expect(() => read(short.subarray(0, 20))).toThrow(/too short/);
  });

  it('refuses a version 2 header over the size cap before it arrives', () => {
    const big = proxyV2('203.0.113.7', Buffer.alloc(maxProxyHeaderBytes));
    expect(() => read(big.subarray(0, 16))).toThrow(/more than/);
  });

  it('tells a PROXY signature from the first bytes alone, without reading past it', () => {
    expect(proxySignatureIn(Buffer.from('PROXY '))).toBe(ProxyHeaderState.Read);
    expect(proxySignatureIn(Buffer.from('PROXY garbage that is no header'))).toBe(ProxyHeaderState.Read);
    expect(proxySignatureIn(proxyV2('203.0.113.7').subarray(0, 12))).toBe(ProxyHeaderState.Read);
    expect(proxySignatureIn(Buffer.from('PRO'))).toBe(ProxyHeaderState.Incomplete);
    expect(proxySignatureIn(proxyV2('203.0.113.7').subarray(0, 5))).toBe(ProxyHeaderState.Incomplete);
    expect(proxySignatureIn(Buffer.alloc(0))).toBe(ProxyHeaderState.Incomplete);
    expect(proxySignatureIn(LDAP_START)).toBe(ProxyHeaderState.Absent);
    expect(proxySignatureIn(Buffer.from('PROXZ'))).toBe(ProxyHeaderState.Absent);
  });

  it('never repeats what the header said in its errors', () => {
    expect(() => read(Buffer.from('PROXY SECRETSTUFF a b 1 2\r\n'))).toThrow(ProxyHeaderError);
    try {
      read(Buffer.from('PROXY SECRETSTUFF a b 1 2\r\n'));
    } catch (error) {
      expect(String(error)).not.toContain('SECRETSTUFF');
    }
  });
});
