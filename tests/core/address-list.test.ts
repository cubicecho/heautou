import { addressEntriesOf, canonicalAddress, createAddressCheck, rangesIn } from '../../server/core/address-list.ts';

describe('address lists', () => {
  it('splits a variable on commas, and gives null when it lists nothing', () => {
    expect(addressEntriesOf(' 10.0.0.1 , fd00::/8,,')).toEqual(['10.0.0.1', 'fd00::/8']);
    expect(addressEntriesOf(' , ')).toBeNull();
    expect(addressEntriesOf(undefined)).toBeNull();
  });

  it('matches addresses, ranges and IPv4 addresses mapped into IPv6', () => {
    const isListed = createAddressCheck(['10.0.0.1', '172.18.0.0/16', 'fd00::/8'], 'LDAP_TRUSTED_PROXIES');
    expect(['10.0.0.1', '::ffff:10.0.0.1', '172.18.9.9', 'fd00::5'].map(isListed)).toEqual([true, true, true, true]);
    expect(['10.0.0.2', '127.0.0.1', '::1', undefined].map(isListed)).toEqual([false, false, false, false]);
  });

  it('refuses an entry that is no address, naming the variable', () => {
    expect(() => createAddressCheck(['haproxy'], 'LDAP_TRUSTED_PROXIES')).toThrow(/LDAP_TRUSTED_PROXIES has "haproxy"/);
    expect(() => createAddressCheck(['10.0.0.0/x'], 'LDAP_TRUSTED_PROXIES')).toThrow(/10.0.0.0\/x/);
  });

  it('takes a prefix only as digits in range, and never an empty one or /0', () => {
    const refused = [
      '10.0.0.5/',
      '10.0.0.0/0',
      '::/0',
      '10.0.0.0/33',
      'fd00::/129',
      '10.0.0.0/+8',
      '10.0.0.0/ 8',
      '10.0.0.0/8.0',
      '10.0.0.0/0x8',
      '10.0.0.0/1e1',
      '10.0.0.0/8/8',
      '10.0.0.0/-1',
    ];
    for (const entry of refused) {
      expect(() => createAddressCheck([entry], 'LDAP_TRUSTED_PROXIES'), entry).toThrow(/LDAP_TRUSTED_PROXIES has/);
    }
    expect(() => createAddressCheck(['10.0.0.5/32', '10.0.0.0/1', 'fd00::1/128'], 'X')).not.toThrow();
  });

  it('names the entries wider than one address', () => {
    expect(rangesIn(['10.0.0.5', '10.0.0.5/32', '10.0.0.0/24', 'fd00::1/128', 'fd00::/64'], 'X')).toEqual([
      '10.0.0.0/24',
      'fd00::/64',
    ]);
  });

  it('writes addresses one way: mapped IPv4 unmapped, IPv6 short and lower case', () => {
    expect(canonicalAddress('::ffff:10.0.0.5')).toBe('10.0.0.5');
    expect(canonicalAddress('::FFFF:0a00:0005')).toBe('10.0.0.5');
    expect(canonicalAddress('2001:0DB8:0:0:0:0:0:7')).toBe('2001:db8::7');
    expect(canonicalAddress('10.0.0.5')).toBe('10.0.0.5');
    expect(canonicalAddress('')).toBe('');
  });
});
