import { BindRequest, FilterParser, ModifyRequest, SearchRequest } from 'ldapts';
import { LDAP_DEFAULTS } from '../../server/core/defaults.ts';
import { BerError, readElement } from '../../server/ldap/ber.ts';
import { FilterKind } from '../../server/ldap/filter.ts';
import {
  BindAuth,
  decodeRequest,
  encodeResult,
  LdapOp,
  type LdapRequest,
  RequestKind,
  type RequestLimits,
  ResultCode,
} from '../../server/ldap/protocol.ts';

/**
 * Decodes one message from its bytes.
 *
 * @param bytes - The message.
 * @param [limits] - Request limits to replace.
 * @returns The request.
 */
function decode(bytes: Buffer, limits: Partial<RequestLimits> = {}): LdapRequest {
  const read = readElement(bytes, 0);
  if (read === null) {
    throw new Error('the message is incomplete');
  }
  return decodeRequest(read.element, { ...LDAP_DEFAULTS, ...limits });
}

describe('LDAP messages', () => {
  it('decodes a simple bind', () => {
    // messageID 1, version 3, name "cn=admin", simple password "pw".
    const bytes = Buffer.from('30160201016011020103040863 6e3d61646d696e80027077'.replaceAll(' ', ''), 'hex');
    expect(decode(bytes)).toEqual({
      kind: RequestKind.Bind,
      messageId: 1,
      version: 3,
      name: 'cn=admin',
      auth: { kind: BindAuth.Simple, password: 'pw' },
    });
  });

  it('decodes a search and its filter as ldapts writes them', () => {
    const request = new SearchRequest({
      messageId: 7,
      baseDN: 'dc=home,dc=lan',
      scope: 'one',
      sizeLimit: 5,
      returnAttributeValues: false,
      filter: FilterParser.parseString('(&(objectClass=inetOrgPerson)(|(uid=ali*ce)(!(mail=*)))(cn~=Ada)(uid>=b))'),
      attributes: ['uid', 'cn'],
    });
    expect(decode(request.write())).toEqual({
      kind: RequestKind.Search,
      messageId: 7,
      base: 'dc=home,dc=lan',
      scope: 1,
      sizeLimit: 5,
      typesOnly: true,
      attributes: ['uid', 'cn'],
      filter: {
        kind: FilterKind.And,
        filters: [
          { kind: FilterKind.Equality, attribute: 'objectClass', value: 'inetOrgPerson' },
          {
            kind: FilterKind.Or,
            filters: [
              { kind: FilterKind.Substrings, attribute: 'uid', initial: 'ali', any: [], final: 'ce' },
              { kind: FilterKind.Not, filter: { kind: FilterKind.Present, attribute: 'mail' } },
            ],
          },
          { kind: FilterKind.Approx, attribute: 'cn', value: 'Ada' },
          { kind: FilterKind.GreaterOrEqual, attribute: 'uid', value: 'b' },
        ],
      },
    });
  });

  it('refuses a filter nested deeper than the limit', () => {
    const request = new SearchRequest({
      messageId: 2,
      baseDN: '',
      filter: FilterParser.parseString('(!(!(!(uid=a))))'),
    });
    expect(decode(request.write(), { maxFilterDepth: 3 })).toMatchObject({ kind: RequestKind.Search });
    expect(() => decode(request.write(), { maxFilterDepth: 2 })).toThrow(BerError);
  });

  it('refuses a filter with more parts than the limit, however shallow', () => {
    const request = new SearchRequest({
      messageId: 2,
      baseDN: '',
      filter: FilterParser.parseString('(|(uid=a)(uid=b)(uid=c))'),
    });
    expect(decode(request.write(), { maxFilterNodes: 4 })).toMatchObject({ kind: RequestKind.Search });
    expect(() => decode(request.write(), { maxFilterNodes: 3 })).toThrow(BerError);
  });

  it('refuses a bind name, search base or filter value longer than its limit', () => {
    const longName = `cn=${'a'.repeat(LDAP_DEFAULTS.maxDnBytes)}`;
    const bind = new BindRequest({ messageId: 4, dn: longName, password: 'pw' });
    expect(() => decode(bind.write())).toThrow(/bind name/);
    const search = new SearchRequest({ messageId: 5, baseDN: longName, filter: FilterParser.parseString('(uid=a)') });
    expect(() => decode(search.write())).toThrow(/search base/);
    const longValue = new SearchRequest({
      messageId: 6,
      baseDN: '',
      filter: FilterParser.parseString(`(memberOf=${'a'.repeat(LDAP_DEFAULTS.maxValueBytes + 1)})`),
    });
    expect(() => decode(longValue.write())).toThrow(/filter value/);
  });

  it('reads a write as the response it gets', () => {
    const request = new ModifyRequest({ messageId: 3, dn: 'uid=ada,dc=x', changes: [] });
    expect(decode(request.write())).toEqual({
      kind: RequestKind.Write,
      messageId: 3,
      responseOp: LdapOp.ModifyResponse,
    });
  });

  it('refuses a message without an operation, or with one a client does not send', () => {
    expect(() => decode(Buffer.from([0x30, 0x03, 0x02, 0x01, 0x01]))).toThrow(BerError);
    expect(() => decode(Buffer.from([0x30, 0x05, 0x02, 0x01, 0x01, 0x61, 0x00]))).toThrow(BerError);
  });

  it.each([
    ['-1', '0201ff'],
    ['2^31', '0205' + '0080000000'],
  ])('refuses the message ID %s', (_id, integer) => {
    const unbind = '4200';
    const body = integer + unbind;
    const bytes = Buffer.from(`30${(body.length / 2).toString(16).padStart(2, '0')}${body}`, 'hex');
    expect(() => decode(bytes)).toThrow(/message ID/);
  });

  it('encodes an LDAPResult', () => {
    expect(encodeResult(1, LdapOp.BindResponse, ResultCode.InvalidCredentials, 'no')).toEqual(
      Buffer.from('300e0201016109' + '0a0131' + '0400' + '04026e6f', 'hex'),
    );
  });
});
