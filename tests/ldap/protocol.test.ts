import { FilterParser, ModifyRequest, SearchRequest } from 'ldapts';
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
  ResultCode,
} from '../../server/ldap/protocol.ts';

/**
 * Decodes one message from its bytes.
 *
 * @param bytes - The message.
 * @param [maxFilterDepth] - How deep filters may nest.
 * @returns The request.
 */
function decode(bytes: Buffer, maxFilterDepth = LDAP_DEFAULTS.maxFilterDepth): LdapRequest {
  const read = readElement(bytes, 0);
  if (read === null) {
    throw new Error('the message is incomplete');
  }
  return decodeRequest(read.element, maxFilterDepth);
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
    expect(decode(request.write(), 3)).toMatchObject({ kind: RequestKind.Search });
    expect(() => decode(request.write(), 2)).toThrow(BerError);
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

  it('encodes an LDAPResult', () => {
    expect(encodeResult(1, LdapOp.BindResponse, ResultCode.InvalidCredentials, 'no')).toEqual(
      Buffer.from('300e0201016109' + '0a0131' + '0400' + '04026e6f', 'hex'),
    );
  });
});
