// OpenSSH public keys as a user pastes them (`type base64 [comment]`, one line of `authorized_keys` without options):
// checked against the key's own encoding (RFC 4253, section 6.6; RFC 5656; the OpenSSH PROTOCOL.u2f notes) and
// fingerprinted as `ssh-keygen -lf` shows it.
import { createHash } from 'node:crypto';
import { SSH_KEY_DEFAULTS, type SshKeySettings } from './defaults.ts';
import { badInput } from './errors.ts';

/** The key types a user may add. DSA and the certificate types are left out. */
export const SshKeyType = {
  Ed25519: 'ssh-ed25519',
  EcdsaP256: 'ecdsa-sha2-nistp256',
  EcdsaP384: 'ecdsa-sha2-nistp384',
  EcdsaP521: 'ecdsa-sha2-nistp521',
  /** An Ed25519 key on a security key (FIDO). */
  SkEd25519: 'sk-ssh-ed25519@openssh.com',
  /** A P-256 key on a security key (FIDO). */
  SkEcdsaP256: 'sk-ecdsa-sha2-nistp256@openssh.com',
  Rsa: 'ssh-rsa',
} as const;
export type SshKeyType = (typeof SshKeyType)[keyof typeof SshKeyType];

/** A public key, checked. */
export interface SshPublicKey {
  type: SshKeyType;
  /** The key blob, base64, as the line had it. */
  key: string;
  /** What followed the key on the line, such as `ada@laptop`. Empty when nothing did. */
  comment: string;
  /** `SHA256:` and the unpadded base64 of the blob's SHA-256, as `ssh-keygen -lf` prints it. */
  fingerprint: string;
}

/** Bytes in the length before each string of a key blob. */
const LENGTH_BYTES = 4;
/** Bytes in an Ed25519 public key. */
const ED25519_KEY_BYTES = 32;
/** Bits in a byte. */
const BITS_PER_BYTE = 8;
/** The fingerprint's prefix, naming its hash. */
const FINGERPRINT_PREFIX = 'SHA256:';
/** A base64 blob as it may appear on the line: padded, with no line breaks. */
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** Whitespace between the parts of the line. */
const SEPARATOR = /\s+/;
/** A character no comment may hold: a control character, or a format character such as U+202E, which reorders text. */
const HIDDEN_CHARACTER = /[\p{Cc}\p{Cf}]/u;
/** What an uncompressed elliptic curve point starts with. */
const UNCOMPRESSED_POINT = 0x04;
/** The smallest RSA public exponent taken. */
const MIN_RSA_EXPONENT = 3;
/** What every refusal starts with, naming the field. */
const FIELD = 'key';

/** An ECDSA curve as a key names it, and the length of its uncompressed point: 0x04, then X and Y. */
interface Curve {
  name: string;
  pointBytes: number;
}

/** P-256: 32-byte coordinates. */
const NISTP256: Curve = Object.freeze({ name: 'nistp256', pointBytes: 65 });

/** The curve an ECDSA key names inside its blob, by key type. */
const CURVE_OF: Readonly<Partial<Record<SshKeyType, Curve>>> = Object.freeze({
  [SshKeyType.EcdsaP256]: NISTP256,
  // P-384: 48-byte coordinates.
  [SshKeyType.EcdsaP384]: Object.freeze({ name: 'nistp384', pointBytes: 97 }),
  // P-521: 66-byte coordinates.
  [SshKeyType.EcdsaP521]: Object.freeze({ name: 'nistp521', pointBytes: 133 }),
  [SshKeyType.SkEcdsaP256]: NISTP256,
});

/**
 * Refuses a key with a sentence for the user.
 *
 * @param problem - What is wrong.
 * @returns The error to throw.
 */
const refuse = (problem: string): Error => badInput(`${FIELD}: ${problem}`);

/**
 * Reads the length-prefixed strings a key blob is made of, refusing one that runs past the end.
 *
 * @param blob - The key blob.
 * @returns A reader: `next` gives the next string, `isDone` says whether the blob is used up.
 */
function blobReader(blob: Buffer): { next: () => Buffer; isDone: () => boolean } {
  let offset = 0;
  return {
    next: () => {
      const hasLength = offset + LENGTH_BYTES <= blob.length;
      if (!hasLength) {
        throw refuse('the key is cut short. Paste the whole line from the .pub file.');
      }
      const length = blob.readUInt32BE(offset);
      const start = offset + LENGTH_BYTES;
      if (start + length > blob.length) {
        throw refuse('the key is cut short. Paste the whole line from the .pub file.');
      }
      offset = start + length;
      return blob.subarray(start, offset);
    },
    isDone: () => offset === blob.length,
  };
}

/**
 * Counts the bits of an RSA modulus, an mpint: big-endian, with a zero byte first when its top bit is set.
 *
 * @param modulus - The mpint's bytes.
 * @returns Its length in bits.
 */
function bitLength(modulus: Buffer): number {
  const firstNonZero = modulus.findIndex((byte) => byte !== 0);
  if (firstNonZero === -1) {
    return 0;
  }
  const top = modulus[firstNonZero] ?? 0;
  return (modulus.length - firstNonZero - 1) * BITS_PER_BYTE + top.toString(2).length;
}

/**
 * Checks what follows the type in a key blob, for each type.
 *
 * @param reader - The blob, past its type.
 * @param settings - The smallest RSA key allowed.
 */
type BodyCheck = (reader: ReturnType<typeof blobReader>, settings: SshKeySettings, type: SshKeyType) => void;

/**
 * Checks an Ed25519 key: 32 bytes.
 *
 * @param reader - The blob, past its type.
 */
const checkEd25519: BodyCheck = (reader) => {
  if (reader.next().length !== ED25519_KEY_BYTES) {
    throw refuse('this Ed25519 key is not 32 bytes long.');
  }
};

/**
 * Checks an ECDSA key: its curve, named as its type names it, then its point, uncompressed and of the curve's length.
 *
 * @param reader - The blob, past its type.
 * @param _settings - Unused.
 * @param type - The key's type.
 */
const checkEcdsa: BodyCheck = (reader, _settings, type) => {
  const named = reader.next().toString('latin1');
  const curve = CURVE_OF[type];
  if (named !== curve?.name) {
    throw refuse(`this ${type} key names the curve "${named.slice(0, SSH_KEY_DEFAULTS.maxCommentLength)}".`);
  }
  const point = reader.next();
  const isWellFormed = point.length === curve.pointBytes && point[0] === UNCOMPRESSED_POINT;
  if (!isWellFormed) {
    throw refuse(`this ${type} key's point is not an uncompressed ${curve.name} point.`);
  }
};

/**
 * Checks an RSA public exponent: odd, and at least 3.
 *
 * @param exponent - The mpint's bytes, big-endian.
 * @returns True when it is.
 */
function isUsableExponent(exponent: Buffer): boolean {
  const significant = exponent.subarray(
    Math.max(
      0,
      exponent.findIndex((byte) => byte !== 0),
    ),
  );
  const isZero = exponent.every((byte) => byte === 0);
  const isOdd = ((significant.at(-1) ?? 0) & 1) === 1;
  const isAboveOne = significant.length > 1 || (significant[0] ?? 0) >= MIN_RSA_EXPONENT;
  return !isZero && isOdd && isAboveOne;
}

/** What every key type's blob holds after its type. */
const BODY_CHECKS: Readonly<Record<SshKeyType, BodyCheck>> = Object.freeze({
  [SshKeyType.Ed25519]: checkEd25519,
  [SshKeyType.EcdsaP256]: checkEcdsa,
  [SshKeyType.EcdsaP384]: checkEcdsa,
  [SshKeyType.EcdsaP521]: checkEcdsa,
  [SshKeyType.SkEd25519]: (reader, settings, type) => {
    checkEd25519(reader, settings, type);
    // The application, such as `ssh:`.
    reader.next();
  },
  [SshKeyType.SkEcdsaP256]: (reader, settings, type) => {
    checkEcdsa(reader, settings, type);
    reader.next();
  },
  [SshKeyType.Rsa]: (reader, settings) => {
    // The public exponent, then the modulus.
    if (!isUsableExponent(reader.next())) {
      throw refuse('this RSA key’s public exponent is not an odd number of at least 3.');
    }
    const bits = bitLength(reader.next());
    if (bits < settings.minRsaBits) {
      throw refuse(`this RSA key has ${bits} bits. Use one of at least ${settings.minRsaBits}, or an Ed25519 key.`);
    }
  },
});

/**
 * Says whether a word is a key type a user may add.
 *
 * @param word - The line's first word.
 * @returns True for one of `SshKeyType`.
 */
function isSshKeyType(word: string): word is SshKeyType {
  return Object.values<string>(SshKeyType).includes(word);
}

/**
 * Fingerprints a key blob as `ssh-keygen -lf` does.
 *
 * @param blob - The key blob.
 * @returns `SHA256:` and the unpadded base64 of its SHA-256.
 */
export function fingerprintOf(blob: Buffer): string {
  return `${FINGERPRINT_PREFIX}${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
}

/**
 * Checks a public key a user pasted.
 *
 * @param line - One line: the key type, the base64 blob and an optional comment.
 * @param [overrides] - SSH key settings to replace, such as the smallest RSA key.
 * @returns The key, its comment and its fingerprint.
 * @throws BAD_USER_INPUT for a type not allowed, a blob that does not decode or names another type, a key cut short
 * or with bytes left over, an RSA key below `minRsaBits` or with an even or tiny exponent, an ECDSA point of the
 * wrong length, or a comment too long or holding control or format characters.
 */
export function parseSshPublicKey(line: string, overrides: Partial<SshKeySettings> = {}): SshPublicKey {
  const settings = { ...SSH_KEY_DEFAULTS, ...overrides };
  const trimmed = line.trim();
  if (trimmed === '') {
    throw refuse('paste a public key, such as the line in ~/.ssh/id_ed25519.pub.');
  }
  if (trimmed.length > settings.maxLineLength) {
    throw refuse(`a public key line is at most ${settings.maxLineLength} characters.`);
  }
  const [type = '', encoded = '', ...rest] = trimmed.split(SEPARATOR);
  const comment = rest.join(' ');
  if (!isSshKeyType(type)) {
    throw refuse(
      `"${type.slice(0, settings.maxCommentLength)}" is not a key type heautou takes. Paste a public key starting with ${Object.values(SshKeyType).join(', ')}, and no options before it.`,
    );
  }
  const isBase64 = BASE64.test(encoded) && encoded.length % LENGTH_BYTES === 0;
  if (!isBase64) {
    throw refuse('the key after the type is not base64. Paste the whole line from the .pub file.');
  }
  const blob = Buffer.from(encoded, 'base64');
  const reader = blobReader(blob);
  const named = reader.next().toString('latin1');
  if (named !== type) {
    throw refuse(`the line says ${type}, but the key inside is ${named}.`);
  }
  BODY_CHECKS[type](reader, settings, type);
  if (!reader.isDone()) {
    throw refuse('the key has bytes left over after its parts.');
  }
  if (comment.length > settings.maxCommentLength) {
    throw refuse(`the comment after the key is at most ${settings.maxCommentLength} characters.`);
  }
  if (HIDDEN_CHARACTER.test(comment)) {
    throw refuse('the comment after the key has control or formatting characters.');
  }
  return { type, key: encoded, comment, fingerprint: fingerprintOf(blob) };
}
