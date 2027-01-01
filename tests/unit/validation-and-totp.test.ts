import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validatePasswordStrength } from '@/server/auth/password';
import { generateHotp, generateTotpSecret, verifyTotp } from '@/server/auth/totp';
import {
  cidrSchema,
  commandBinarySchema,
  hostnameSchema,
  isAllowedLocalHostHeader,
  isCloudMetadataIp,
  isPrivateIp,
  validateOutboundUrl,
} from '@/server/security/validation';
import { resolveSafeChildPath } from '@/server/storage/paths';

describe('Validation & SSRF defenses', () => {
  it('validates hostnames, CIDRs, and executables', () => {
    expect(hostnameSchema.safeParse('api.example.com').success).toBe(true);
    expect(hostnameSchema.safeParse('*.example.com').success).toBe(true);
    expect(hostnameSchema.safeParse('https://bad.com/path').success).toBe(false);

    expect(cidrSchema.safeParse('10.0.0.0/16').success).toBe(true);
    expect(cidrSchema.safeParse('fd00::/48').success).toBe(true);
    expect(cidrSchema.safeParse('10.0.0.0/99').success).toBe(false);

    expect(commandBinarySchema.safeParse('php').success).toBe(true);
    expect(commandBinarySchema.safeParse('rm; curl evil.sh').success).toBe(false);
  });

  it('blocks cloud metadata endpoints and enforces SSRF policy', async () => {
    expect(isCloudMetadataIp('169.254.169.254')).toBe(true);
    expect(isCloudMetadataIp('fd00:ec2::254')).toBe(true);
    expect(isPrivateIp('192.168.1.10')).toBe(true);
    expect(isPrivateIp('8.8.8.8')).toBe(false);

    await expect(
      validateOutboundUrl('http://169.254.169.254/latest/meta-data/', {
        allowLoopback: true,
        allowPrivate: true,
        allowExternal: true,
      }),
    ).rejects.toThrow();

    await expect(
      validateOutboundUrl('http://127.0.0.1:3000/test', {
        allowLoopback: true,
        allowPrivate: false,
        allowExternal: false,
      }),
    ).resolves.toBeDefined();

    await expect(
      validateOutboundUrl('http://93.184.216.34/', {
        allowLoopback: true,
        allowPrivate: false,
        allowExternal: false,
        resolveDns: false,
      }),
    ).rejects.toThrow();
  });

  it('validates Host headers and path traversal/symlink safety', () => {
    expect(isAllowedLocalHostHeader('127.0.0.1:3080')).toBe(true);
    expect(isAllowedLocalHostHeader('localhost:3080')).toBe(true);
    expect(isAllowedLocalHostHeader('evil.example.com')).toBe(false);

    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hqx-path-test-'));
    try {
      expect(() => resolveSafeChildPath(base, '../escape.txt')).toThrow();
      const inside = resolveSafeChildPath(base, 'sub/file.txt');
      expect(inside.startsWith(base)).toBe(true);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('TOTP and password strength', () => {
  it('generates and verifies RFC 6238 TOTP and rejects replay counter', () => {
    const secret = generateTotpSecret();
    const nowMs = 1_700_000_000_000;
    const counter = Math.floor(nowMs / 1000 / 30);
    const code = generateHotp(secret, counter);

    const ok = verifyTotp(secret, code, { nowMs });
    expect(ok.valid).toBe(true);
    expect(ok.matchedCounter).toBe(counter);

    const replay = verifyTotp(secret, code, { nowMs, lastUsedCounter: counter });
    expect(replay.valid).toBe(false);
  });

  it('enforces password strength rules', () => {
    expect(validatePasswordStrength('short').ok).toBe(false);
    expect(validatePasswordStrength('onlylowercase').ok).toBe(false);
    expect(validatePasswordStrength('StrongPass!2027').ok).toBe(true);
  });
});
