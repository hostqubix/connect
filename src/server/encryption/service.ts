import crypto from 'node:crypto';
import { loadOrInitializeMasterKey, type StoredKeyMaterial } from './key-store';

const ENVELOPE_VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

export interface EncryptOptions {
  aad?: string;
  keyMaterial?: StoredKeyMaterial;
  customDataDir?: string;
}

export interface DecryptOptions {
  aad?: string;
  keyMaterial?: StoredKeyMaterial;
  fallbackKeys?: StoredKeyMaterial[];
  customDataDir?: string;
}

export interface EncryptedEnvelopeParts {
  version: string;
  keyId: string;
  iv: Buffer;
  authTag: Buffer;
  ciphertext: Buffer;
}

export function encryptSecret(plaintext: string, options: EncryptOptions = {}): string {
  const material = options.keyMaterial ?? loadOrInitializeMasterKey(options.customDataDir);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, material.key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  if (options.aad) {
    cipher.setAAD(Buffer.from(options.aad, 'utf8'));
  }
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    ENVELOPE_VERSION,
    material.keyId,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join(':');
}

export function encryptBuffer(plaintext: Buffer, options: EncryptOptions = {}): {
  envelope: Buffer;
  keyId: string;
} {
  const material = options.keyMaterial ?? loadOrInitializeMasterKey(options.customDataDir);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, material.key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  if (options.aad) {
    cipher.setAAD(Buffer.from(options.aad, 'utf8'));
  }
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const envelope = Buffer.concat([iv, authTag, ciphertext]);
  return { envelope, keyId: material.keyId };
}

export function decryptBuffer(
  envelope: Buffer,
  options: DecryptOptions & { expectedKeyId?: string } = {},
): Buffer {
  if (envelope.length < IV_LENGTH_BYTES + AUTH_TAG_LENGTH_BYTES) {
    throw new Error('Encrypted buffer is truncated or malformed.');
  }
  const iv = envelope.subarray(0, IV_LENGTH_BYTES);
  const authTag = envelope.subarray(IV_LENGTH_BYTES, IV_LENGTH_BYTES + AUTH_TAG_LENGTH_BYTES);
  const ciphertext = envelope.subarray(IV_LENGTH_BYTES + AUTH_TAG_LENGTH_BYTES);

  const primary = options.keyMaterial ?? loadOrInitializeMasterKey(options.customDataDir);
  const candidates = [primary, ...(options.fallbackKeys ?? [])];
  const selected = options.expectedKeyId
    ? candidates.find((c) => c.keyId === options.expectedKeyId) ?? primary
    : primary;

  const decipher = crypto.createDecipheriv(ALGORITHM, selected.key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  if (options.aad) {
    decipher.setAAD(Buffer.from(options.aad, 'utf8'));
  }
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function parseEnvelope(envelope: string): EncryptedEnvelopeParts {
  const parts = envelope.split(':');
  if (parts.length !== 5) {
    throw new Error('Malformed encrypted secret envelope.');
  }
  const [version, keyId, ivB64, tagB64, ctB64] = parts;
  if (version !== ENVELOPE_VERSION || !keyId || !ivB64 || !tagB64 || ctB64 === undefined) {
    throw new Error(`Unsupported or invalid encryption envelope version: ${version}`);
  }
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(ctB64, 'base64url');
  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error('Invalid IV or authentication tag length in encrypted envelope.');
  }
  return { version, keyId, iv, authTag, ciphertext };
}

export function decryptSecret(envelope: string, options: DecryptOptions = {}): string {
  const parsed = parseEnvelope(envelope);
  const primary = options.keyMaterial ?? loadOrInitializeMasterKey(options.customDataDir);
  const candidates = [primary, ...(options.fallbackKeys ?? [])];
  const keyMaterial = candidates.find((k) => k.keyId === parsed.keyId);
  if (!keyMaterial) {
    throw new Error(`Encryption key "${parsed.keyId}" is unavailable for decryption.`);
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, keyMaterial.key, parsed.iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  if (options.aad) {
    decipher.setAAD(Buffer.from(options.aad, 'utf8'));
  }
  decipher.setAuthTag(parsed.authTag);

  const plaintext = Buffer.concat([decipher.update(parsed.ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}

export function reencryptSecret(
  envelope: string,
  previousKey: StoredKeyMaterial,
  nextKey: StoredKeyMaterial,
  aad?: string,
): string {
  const plaintext = decryptSecret(envelope, { keyMaterial: previousKey, aad });
  return encryptSecret(plaintext, { keyMaterial: nextKey, aad });
}

export function createKeyExportBundle(
  keyMaterial: StoredKeyMaterial,
  passphrase: string,
): string {
  if (passphrase.length < 12) {
    throw new Error('Recovery passphrase must be at least 12 characters long.');
  }
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, derived, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  const payload = JSON.stringify({
    keyId: keyMaterial.keyId,
    keyHex: keyMaterial.key.toString('hex'),
    exportedAt: new Date().toISOString(),
  });
  const ciphertext = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    format: 'hostqubix-key-backup-v1',
    salt: salt.toString('base64url'),
    iv: iv.toString('base64url'),
    authTag: authTag.toString('base64url'),
    ciphertext: ciphertext.toString('base64url'),
  });
}

export function restoreKeyFromExportBundle(bundleJson: string, passphrase: string): Buffer {
  const parsed = JSON.parse(bundleJson) as {
    format?: string;
    salt?: string;
    iv?: string;
    authTag?: string;
    ciphertext?: string;
  };
  if (
    parsed.format !== 'hostqubix-key-backup-v1' ||
    !parsed.salt ||
    !parsed.iv ||
    !parsed.authTag ||
    !parsed.ciphertext
  ) {
    throw new Error('Invalid key backup bundle format.');
  }
  const salt = Buffer.from(parsed.salt, 'base64url');
  const iv = Buffer.from(parsed.iv, 'base64url');
  const authTag = Buffer.from(parsed.authTag, 'base64url');
  const ciphertext = Buffer.from(parsed.ciphertext, 'base64url');
  const derived = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const decipher = crypto.createDecipheriv(ALGORITHM, derived, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  decipher.setAuthTag(authTag);
  const raw = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const inner = JSON.parse(raw) as { keyHex?: string };
  if (!inner.keyHex || !/^[0-9a-fA-F]{64}$/.test(inner.keyHex)) {
    throw new Error('Decrypted key bundle does not contain a valid 256-bit key.');
  }
  return Buffer.from(inner.keyHex, 'hex');
}

export function generateRandomToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function sha256Hex(value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
