import { generateKeyPairSync } from 'node:crypto';
// Public keys made with ssh-keygen (OpenSSH 9), each with the fingerprint `ssh-keygen -lf` printed for it. The
// security key ones were built from the Ed25519 and P-256 keys' bytes, since making one needs the hardware.

/** One public key line and its fingerprint. */
export interface KeyFixture {
  line: string;
  fingerprint: string;
}

export const ED25519: KeyFixture = {
  line: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKR1ZzHT9NZKVYtcQldtjyO0mni+l5TW/empmXsn717z ada@laptop',
  fingerprint: 'SHA256:DD1jO41kZ5EdsQWBbLC0ZnPwKal0MNi7Pf8aSZy+C6k',
};

export const ECDSA_P256: KeyFixture = {
  line: 'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBIc7IL8oVjcICXKQMduw9lWmbFBD+e4szwoSRWCvI9NiWeBIA7u6+eMHyIZzLrPFzvM5d/qZWj40n9WPmknsglA= p256',
  fingerprint: 'SHA256:47FQNgwHNd5TsA2Za9blNUBKa/s/vwS3+08dUrNq6Hc',
};

export const ECDSA_P384: KeyFixture = {
  line: 'ecdsa-sha2-nistp384 AAAAE2VjZHNhLXNoYTItbmlzdHAzODQAAAAIbmlzdHAzODQAAABhBOLhqO/orWQNnziwAedwHL28fTSmmNlbuLtA/qKAjsQTysdl+QajDhOEPkZHKF9kF0O+ooXZg9rTpdptrrJeu8tiNXW5nc5eKd0R8okk8tUisuLFk9aZgRMIHKiZX4joRQ==',
  fingerprint: 'SHA256:2DQYynxplfrIllNhhwTfy/to205505cwNjYOtHFrkOg',
};

export const ECDSA_P521: KeyFixture = {
  line: 'ecdsa-sha2-nistp521 AAAAE2VjZHNhLXNoYTItbmlzdHA1MjEAAAAIbmlzdHA1MjEAAACFBAEoae/cGoQJjCOYCWP9WnAgAlgCM7S5nweRNGdyOwSMdpgPes9GB2n/byIIxMOUBMaWnQhIIFD2ScGtzpO6MjDaegFbwULz0jEGEoWxtgW2SOyn2gUC3Ecmrkgcq+wBMcTMANHGYT984Aro+nBQHnlYBM3XwLOPXccdY3Jd6fLgDue82Q== p521',
  fingerprint: 'SHA256:TGy5R4087UBQXobmf27S40qT80d7QUb7ZNgPOuXts4Y',
};

export const SK_ED25519: KeyFixture = {
  line: 'sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIKR1ZzHT9NZKVYtcQldtjyO0mni+l5TW/empmXsn717zAAAABHNzaDo= yubikey',
  fingerprint: 'SHA256:1XgHZGpPSbVnqPCfzaWohuAWsPMOaMifEGy7JSGq24Q',
};

export const SK_ECDSA_P256: KeyFixture = {
  line: 'sk-ecdsa-sha2-nistp256@openssh.com AAAAInNrLWVjZHNhLXNoYTItbmlzdHAyNTZAb3BlbnNzaC5jb20AAAAIbmlzdHAyNTYAAABBBIc7IL8oVjcICXKQMduw9lWmbFBD+e4szwoSRWCvI9NiWeBIA7u6+eMHyIZzLrPFzvM5d/qZWj40n9WPmknsglAAAAAEc3NoOg== solo',
  fingerprint: 'SHA256:UAh06oyrERlKWjs14rTjIfz/6kjVxEVufaxoybVATlY',
};

export const RSA_2048: KeyFixture = {
  line: 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDhmbPLgUXRPifGwiOjGpUIOr4evJn2mH0FplwyKYvLW+P3Dy6p6wetnuORLkDL02No8CtcZdzFLgCUoM+Lb2uD+SYdQ9dfqQ1tpd2b8MMXOIW9svo6j/PhzasAIB1GIRr6gUzOCIq2hC2Oh61v1IeUMPE1Rgq4MZgkHRafcE5fEdFUfsLtVK428oi9Y2OZ3b1iJ/EIT1QNJEdlcNUqqOrHA4VvtLzGCNYaSR2/GOB6u7Ow2N30dIppB0aZtz5boTPJiR1TW3VN0J8ys7GD3xMVewYLFKvEpQUjCNVOIDgwpH7UrdNRH6bAQHb1lOuHJ7DhBXqCd94ulYBpjFl6ey9J rsa',
  fingerprint: 'SHA256:251upmYaF5gbEILLXHm+DLW4qWlRd2AS2mYVFU/eD74',
};

/** An RSA key below the smallest heautou takes. */
export const RSA_1024: KeyFixture = {
  line: 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAAAgQC0XqDbG+PTQsdgnwCm9B2t4g1c6nTmJPLuCFEZLVoHiUzNnwbj44EyYmTr7kHEabqVWUSlKo18PKrq8XPYKlZXTcWPqPhy6H30olrB7ACw0B932ES2eVV2+OKGTZetz/30P7bXZid+qKIKOqCzVZU5qxWC75JECoLpDLm/IA/ZlQ== short',
  fingerprint: 'SHA256:CB/tQbKjrIecT0VemEBLgawptRKaeG/wmTTHg4OktTo',
};

/** Bytes in the length before each string of a key blob. */
const LENGTH_BYTES = 4;

/**
 * Makes a fresh Ed25519 public key line, for a test that needs many different keys.
 *
 * @param [comment] - What follows the key.
 * @returns The line.
 */
export function freshEd25519Line(comment = 'fresh'): string {
  const { publicKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x ?? '', 'base64url');
  const parts = [Buffer.from('ssh-ed25519'), raw].flatMap((part) => {
    const length = Buffer.alloc(LENGTH_BYTES);
    length.writeUInt32BE(part.length);
    return [length, part];
  });
  return `ssh-ed25519 ${Buffer.concat(parts).toString('base64')} ${comment}`;
}
