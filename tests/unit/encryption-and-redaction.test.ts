import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createKeyExportBundle,
  decryptBuffer,
  decryptSecret,
  encryptBuffer,
  encryptSecret,
  reencryptSecret,
  restoreKeyFromExportBundle,
} from '@/server/encryption/service';
import type { StoredKeyMaterial } from '@/server/encryption/key-store';
import {
  redactBodyByContentType,
  redactHeaders,
  redactQueryParams,
  redactValue,
  sanitizeUrl,
  shouldExcludePathFromBodyCapture,
} from '@/server/security/redaction';

function makeKey(seed?: Buffer): StoredKeyMaterial {
  const key = seed ?? crypto.randomBytes(32);
  return {
    key,
    keyId: crypto.createHash('sha256').update(key).digest('hex').slice(0, 16),
    source: 'env',
  };
}

describe('AES-256-GCM encryption service', () => {
  it('encrypts and decrypts secrets with AAD and random IVs', () => {
    const key = makeKey();
    const ct1 = encryptSecret('cfut_super_secret_token_123', { keyMaterial: key, aad: 'conn:1' });
    const ct2 = encryptSecret('cfut_super_secret_token_123', { keyMaterial: key, aad: 'conn:1' });
    expect(ct1).not.toEqual(ct2); // random IV per call
    expect(ct1).toMatch(/^v1:/);
    expect(decryptSecret(ct1, { keyMaterial: key, aad: 'conn:1' })).toBe('cfut_super_secret_token_123');
  });

  it('rejects tampered ciphertext or wrong AAD or wrong key', () => {
    const key1 = makeKey();
    const key2 = makeKey();
    const ct = encryptSecret('top-secret', { keyMaterial: key1, aad: 'field:a' });
    expect(() => decryptSecret(ct, { keyMaterial: key1, aad: 'field:b' })).toThrow();
    expect(() => decryptSecret(ct, { keyMaterial: key2, aad: 'field:a' })).toThrow();

    const parts = ct.split(':');
    parts[4] = Buffer.from('tampered').toString('base64url');
    expect(() => decryptSecret(parts.join(':'), { keyMaterial: key1, aad: 'field:a' })).toThrow();
  });

  it('supports key rotation and encrypted buffer payloads', () => {
    const oldKey = makeKey();
    const newKey = makeKey();
    const ct = encryptSecret('rotate-me', { keyMaterial: oldKey, aad: 'tok:1' });
    const rotated = reencryptSecret(ct, oldKey, newKey, 'tok:1');
    expect(rotated).toContain(`:${newKey.keyId}:`);
    expect(decryptSecret(rotated, { keyMaterial: newKey, aad: 'tok:1' })).toBe('rotate-me');

    const buf = Buffer.from('binary-ish json payload');
    const enc = encryptBuffer(buf, { keyMaterial: newKey, aad: 'payload:1' });
    const dec = decryptBuffer(enc.envelope, { keyMaterial: newKey, aad: 'payload:1' });
    expect(dec.equals(buf)).toBe(true);
  });

  it('exports and restores master key with passphrase', () => {
    const key = makeKey();
    const bundle = createKeyExportBundle(key, 'correct-horse-battery-staple');
    const restored = restoreKeyFromExportBundle(bundle, 'correct-horse-battery-staple');
    expect(restored.equals(key.key)).toBe(true);
    expect(() => restoreKeyFromExportBundle(bundle, 'wrong-passphrase-1234')).toThrow();
  });
});

describe('Centralized recursive redaction', () => {
  it('redacts sensitive headers and bearer tokens', () => {
    const out = redactHeaders({
      Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456.sig',
      Cookie: 'session=secret123',
      'Set-Cookie': 'hqx_session=abc; HttpOnly',
      'Cf-Access-Jwt-Assertion': 'secret.jwt.token',
      Accept: 'application/json',
    });
    expect(out.Authorization).toBe('[REDACTED]');
    expect(out.Cookie).toBe('[REDACTED]');
    expect(out['Set-Cookie']).toBe('[REDACTED]');
    expect(out['Cf-Access-Jwt-Assertion']).toBe('[REDACTED]');
    expect(out.Accept).toBe('application/json');
  });

  it('redacts nested JSON fields, query params, and URLs', () => {
    const input = {
      user: 'alice',
      password: 'my-password',
      nested: { api_token: 'tok_abc', ok: true, items: [{ secret: 's1' }] },
    };
    const out = redactValue(input) as typeof input;
    expect(out.user).toBe('alice');
    expect(out.password).toBe('[REDACTED]');
    expect(out.nested.api_token).toBe('[REDACTED]');
    expect(out.nested.items[0]?.secret).toBe('[REDACTED]');

    const q = redactQueryParams(new URLSearchParams('page=1&token=secret&code=auth123'));
    expect(q.page).toBe('1');
    expect(q.token).toBe('[REDACTED]');

    const sanitized = sanitizeUrl('https://user:pass@example.com/cb?access_token=abc&ok=1');
    expect(sanitized).not.toContain('pass');
    expect(sanitized).not.toContain('abc');
    expect(sanitized).toContain('ok=1');
  });

  it('omits unparseable JSON and multipart payloads', () => {
    const brokenJson = redactBodyByContentType('{"password":"leak', 'application/json');
    expect(brokenJson.body).toBeNull();
    expect(brokenJson.omittedReason).toBe('unparseable_json_omitted');

    const mp = redactBodyByContentType('--boundary\r\nfile bytes', 'multipart/form-data; boundary=x');
    expect(mp.omittedReason).toBe('multipart_omitted');
    expect(mp.body).toContain('omitted');
  });

  it('excludes auth and payment paths from body capture', () => {
    expect(shouldExcludePathFromBodyCapture('/api/login')).toBe(true);
    expect(shouldExcludePathFromBodyCapture('/oauth2/token')).toBe(true);
    expect(shouldExcludePathFromBodyCapture('/checkout/card')).toBe(true);
    expect(shouldExcludePathFromBodyCapture('/api/items')).toBe(false);
  });
});
