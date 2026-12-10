import { addressEntriesOf, createAddressCheck } from '../../server/core/address-list.ts';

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
});
