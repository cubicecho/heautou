import { SSH_KEY_DEFAULTS } from '../../server/core/defaults.ts';
import { parseSshPublicKey, SshKeyType } from '../../server/core/ssh-public-key.ts';
import {
  ECDSA_P256,
  ECDSA_P384,
  ECDSA_P521,
  ED25519,
  RSA_1024,
  RSA_2048,
  SK_ECDSA_P256,
  SK_ED25519,
} from './ssh-key-fixtures.ts';

/**
 * Builds a key blob from its parts, each length-prefixed.
 *
 * @param parts - The strings, in order.
 * @returns The blob, base64.
 */
function blobOf(...parts: (string | Buffer)[]): string {
  return Buffer.concat(
    parts.flatMap((part) => {
      const bytes = Buffer.from(part);
      const length = Buffer.alloc(4);
      length.writeUInt32BE(bytes.length);
      return [length, bytes];
    }),
  ).toString('base64');
}

/**
 * Says what a line is refused for.
 *
 * @param line - The pasted line.
 * @returns The error's message.
 */
function refusalOf(line: string): string {
  try {
    parseSshPublicKey(line);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error(`"${line}" was taken.`);
}

describe('SSH public keys', () => {
  it.each([
    [SshKeyType.Ed25519, ED25519, 'ada@laptop'],
    [SshKeyType.EcdsaP256, ECDSA_P256, 'p256'],
    [SshKeyType.EcdsaP384, ECDSA_P384, ''],
    [SshKeyType.EcdsaP521, ECDSA_P521, 'p521'],
    [SshKeyType.SkEd25519, SK_ED25519, 'yubikey'],
    [SshKeyType.SkEcdsaP256, SK_ECDSA_P256, 'solo'],
    [SshKeyType.Rsa, RSA_2048, 'rsa'],
  ])('takes %s, fingerprinted as ssh-keygen -lf prints it', (type, fixture, comment) => {
    const parsed = parseSshPublicKey(`  ${fixture.line}\n`);
    expect(parsed).toEqual({
      type,
      key: fixture.line.split(' ')[1],
      comment,
      fingerprint: fixture.fingerprint,
    });
  });

  it('keeps a comment of several words', () => {
    expect(parseSshPublicKey(`${ED25519.line} work  laptop`).comment).toBe('ada@laptop work laptop');
  });

  it('refuses a type it does not take, options before the key, and an empty line', () => {
    expect(refusalOf('ssh-dss AAAAB3NzaC1kc3MAAAA=')).toMatch(/"ssh-dss" is not a key type/);
    expect(refusalOf(`from="10.0.0.1" ${ED25519.line}`)).toMatch(/is not a key type/);
    expect(refusalOf('   ')).toMatch(/paste a public key/);
  });

  it('refuses a blob that is not base64, or names another type than the line', () => {
    expect(refusalOf('ssh-ed25519 not*base64')).toMatch(/not base64/);
    expect(refusalOf('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKR1')).toMatch(/not base64|cut short/);
    const rsaBlob = RSA_2048.line.split(' ')[1];
    expect(refusalOf(`ssh-ed25519 ${rsaBlob}`)).toMatch(/says ssh-ed25519, but the key inside is ssh-rsa/);
  });

  it('refuses a key cut short, of the wrong size, with bytes left over or on another curve', () => {
    expect(refusalOf(`ssh-ed25519 ${blobOf('ssh-ed25519')}`)).toMatch(/cut short/);
    expect(refusalOf(`ssh-ed25519 ${blobOf('ssh-ed25519', Buffer.alloc(31))}`)).toMatch(/not 32 bytes/);
    expect(refusalOf(`ssh-ed25519 ${blobOf('ssh-ed25519', Buffer.alloc(32), 'extra')}`)).toMatch(/left over/);
    expect(refusalOf(`ecdsa-sha2-nistp256 ${blobOf('ecdsa-sha2-nistp256', 'nistp384', 'point')}`)).toMatch(
      /names the curve "nistp384"/,
    );
  });

  it('refuses an RSA key under the smallest size', () => {
    expect(refusalOf(RSA_1024.line)).toMatch(new RegExp(`1024 bits.*at least ${SSH_KEY_DEFAULTS.minRsaBits}`));
  });

  it('refuses a comment too long or with control characters, and a line too long', () => {
    expect(refusalOf(`${ED25519.line}${'x'.repeat(SSH_KEY_DEFAULTS.maxCommentLength)}`)).toMatch(/comment/);
    expect(refusalOf(`${ED25519.line} a\u0007b`)).toMatch(/control characters/);
    expect(refusalOf(`${ED25519.line} ${'x'.repeat(SSH_KEY_DEFAULTS.maxLineLength)}`)).toMatch(/at most/);
  });
});
