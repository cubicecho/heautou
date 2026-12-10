import { type Attributes, type Filter, FilterKind, matchesFilter } from '../../server/ldap/filter.ts';

const ADA: Attributes = {
  objectClass: ['top', 'inetOrgPerson'],
  uid: ['ada'],
  cn: ['Ada Lovelace'],
  memberOf: ['cn=admins,ou=groups,dc=home,dc=lan'],
};

/**
 * Builds an equality filter.
 *
 * @param attribute - The attribute.
 * @param value - The value.
 * @returns The filter.
 */
function equals(attribute: string, value: string): Filter {
  return { kind: FilterKind.Equality, attribute, value };
}

describe('filters', () => {
  it('compares equality and approx in any case, attribute names too', () => {
    expect(matchesFilter(equals('OBJECTCLASS', 'InetOrgPerson'), ADA)).toBe(true);
    expect(matchesFilter({ kind: FilterKind.Approx, attribute: 'cn', value: 'ada lovelace' }, ADA)).toBe(true);
    expect(matchesFilter(equals('uid', 'grace'), ADA)).toBe(false);
  });

  it('compares memberOf as a DN', () => {
    expect(matchesFilter(equals('memberOf', 'CN=Admins, OU=groups, DC=home, DC=lan'), ADA)).toBe(true);
    expect(matchesFilter(equals('memberOf', 'cn=admins'), ADA)).toBe(false);
  });

  it('matches one memberOf filter against many entries, each by its own groups', () => {
    const filter = equals('memberOf', 'CN=Admins,OU=Groups,DC=home,DC=lan');
    const grace: Attributes = { uid: ['grace'], memberOf: ['cn=users,ou=groups,dc=home,dc=lan'] };
    const hedy: Attributes = { uid: ['hedy'], memberOf: ['cn=users,ou=groups,dc=home,dc=lan', ...ADA.memberOf] };
    expect([ADA, grace, hedy, grace].map((entry) => matchesFilter(filter, entry))).toEqual([true, false, true, false]);
    expect(matchesFilter(equals('member', 'not a name'), { member: ['not a name'] })).toBe(false);
  });

  it('matches substrings in order', () => {
    const substrings = (initial: string | null, any: string[], final: string | null): Filter => ({
      kind: FilterKind.Substrings,
      attribute: 'cn',
      initial,
      any,
      final,
    });
    expect(matchesFilter(substrings('ADA', [], null), ADA)).toBe(true);
    expect(matchesFilter(substrings(null, ['love'], 'lace'), ADA)).toBe(true);
    expect(matchesFilter(substrings(null, ['lace', 'love'], null), ADA)).toBe(false);
    expect(matchesFilter(substrings('ada lovel', [], 'velace'), ADA)).toBe(false);
    // U+0130 lower-cases to two characters, both taken by the any part, so the final part has nothing left.
    expect(matchesFilter(substrings(null, ['\u0130'], '\u0307'), { cn: ['\u0130'] })).toBe(false);
  });

  it('combines with and, or and not, and matches nothing on an attribute the entry lacks', () => {
    const present = (attribute: string): Filter => ({ kind: FilterKind.Present, attribute });
    expect(matchesFilter({ kind: FilterKind.And, filters: [present('uid'), equals('uid', 'ada')] }, ADA)).toBe(true);
    expect(matchesFilter({ kind: FilterKind.Or, filters: [present('mail'), equals('uid', 'x')] }, ADA)).toBe(false);
    expect(matchesFilter({ kind: FilterKind.Not, filter: present('mail') }, ADA)).toBe(true);
    expect(matchesFilter(equals('mail', 'x'), ADA)).toBe(false);
    expect(matchesFilter({ kind: FilterKind.Extensible }, ADA)).toBe(false);
  });

  it('orders strings for greater-or-equal and less-or-equal', () => {
    expect(matchesFilter({ kind: FilterKind.GreaterOrEqual, attribute: 'uid', value: 'ab' }, ADA)).toBe(true);
    expect(matchesFilter({ kind: FilterKind.LessOrEqual, attribute: 'uid', value: 'ab' }, ADA)).toBe(false);
  });
});
