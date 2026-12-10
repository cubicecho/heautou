import { DnError, deriveBaseDn, dnKey, escapeDnValue, formatDn, isUnder, parseDn } from '../../server/ldap/dn.ts';

/** How long a million-character value may take to read, in milliseconds. */
const LONG_VALUE_MS = 250;

describe('distinguished names', () => {
  it('parses components with spaces around the separators', () => {
    expect(parseDn(' uid = ada , ou=people,dc=home ')).toEqual([
      [{ type: 'uid', value: 'ada' }],
      [{ type: 'ou', value: 'people' }],
      [{ type: 'dc', value: 'home' }],
    ]);
    expect(parseDn('')).toEqual([]);
  });

  it('parses escaped characters, hex bytes and multi-valued components', () => {
    expect(parseDn('cn=Smith\\, Ada+uid=ada,dc=x')).toEqual([
      [
        { type: 'cn', value: 'Smith, Ada' },
        { type: 'uid', value: 'ada' },
      ],
      [{ type: 'dc', value: 'x' }],
    ]);
    expect(parseDn('cn=caf\\C3\\A9')[0]?.[0]?.value).toBe('café');
    expect(parseDn('cn=\\ trailing\\ ')[0]?.[0]?.value).toBe(' trailing ');
    expect(parseDn('cn=a  \\,  b  ,dc=x')[0]?.[0]?.value).toBe('a  ,  b');
  });

  it('reads a long value in time that grows with its length', () => {
    const value = 'a'.repeat(1_000_000);
    const started = performance.now();
    expect(parseDn(`cn=${value},dc=x`)[0]?.[0]?.value).toBe(value);
    expect(performance.now() - started).toBeLessThan(LONG_VALUE_MS);
  });

  it.each(['uid', 'uid=ada,', '1bad=x', 'cn=a"b', 'cn=a\\'])('refuses %j', (text) => {
    expect(() => parseDn(text)).toThrow(DnError);
  });

  it('escapes values so they parse back', () => {
    const value = ' #a,b+c;d<e>f"g\\h=i ';
    const written = escapeDnValue(value);
    expect(written).toBe('\\ #a\\,b\\+c\\;d\\<e\\>f\\"g\\\\h\\=i\\ ');
    expect(escapeDnValue('#a')).toBe('\\#a');
    expect(parseDn(`cn=${written}`)[0]?.[0]?.value).toBe(value);
    expect(formatDn([[{ type: 'cn', value: 'a,b' }]])).toBe('cn=a\\,b');
  });

  it('compares names normalized', () => {
    expect(dnKey('UID=Ada, OU=People,DC=Home')).toBe(dnKey('uid=ada,ou=people,dc=home'));
    expect(dnKey('not a dn')).toBeNull();
    const base = parseDn('dc=Home,dc=lan');
    expect(isUnder(parseDn('uid=ada,ou=people,dc=home,dc=LAN'), base)).toBe(true);
    expect(isUnder(base, base)).toBe(true);
    expect(isUnder(parseDn('dc=other,dc=lan'), base)).toBe(false);
    expect(isUnder(parseDn('dc=lan'), base)).toBe(false);
    expect(isUnder(base, [])).toBe(true);
  });

  it.each([
    ['https://auth.home.lan/oidc', 'dc=home,dc=lan'],
    ['https://a.b.home.lan/oidc', 'dc=b,dc=home,dc=lan'],
    ['https://home.lan/oidc', 'dc=home,dc=lan'],
    ['http://localhost:3000/oidc', 'dc=localhost'],
    ['http://127.0.0.1:3000/oidc', 'dc=heautou'],
    ['http://[::1]:3000/oidc', 'dc=heautou'],
  ])('derives the base DN of %s as %s', (issuer, baseDn) => {
    expect(deriveBaseDn(issuer)).toBe(baseDn);
  });
});
