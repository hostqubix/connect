import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CloudflareApiError } from '@/server/cloudflare/client';
import { formatActionableCloudflareError } from '@/server/cloudflare/errors';
import {
  exportRecoveryKeyFile,
  parseAndValidateRecoveryFile,
  RECOVERY_FILE_FORMAT,
  restoreEncryptionKeyFromFile,
} from '@/server/encryption/recovery';
import { clearKeyCache, loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import { encryptSecret } from '@/server/encryption/service';
import { performFactoryReset } from '@/server/system/reset';
import { resolveDefaultDataDir } from '@/server/storage/paths';

let tmpDir: string;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-corr-'));
  process.env.CONNECT_DATA_DIR = tmpDir;
  process.env.HOSTQUBIX_DISABLE_KEYCHAIN = 'true';
  process.env.HOSTQUBIX_DB_PATH = path.join(tmpDir, 'database', 'connect.sqlite');
  clearKeyCache();

  const { resetGlobalDatabaseForTest } = await import('@/server/database/client');
  const { resetMigrationCache, runMigrations } = await import('@/server/database/migrate');
  resetMigrationCache();
  const inst = resetGlobalDatabaseForTest(process.env.HOSTQUBIX_DB_PATH);
  runMigrations(inst);
});

afterAll(async () => {
  const { closeDatabase } = await import('@/server/database/client');
  closeDatabase();
  clearKeyCache();
  delete process.env.CONNECT_DATA_DIR;
  delete process.env.HOSTQUBIX_DB_PATH;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Encryption recovery key export & restore', () => {
  it('exports raw recovery key, validates checksum, and rejects tampering', () => {
    const exported = exportRecoveryKeyFile({
      mode: 'raw_recovery',
      customDataDir: tmpDir,
    });
    expect(exported.filename).toMatch(/^connect-recovery-key-/);
    const parsedJson = JSON.parse(exported.content) as Record<string, unknown>;
    expect(parsedJson.format).toBe(RECOVERY_FILE_FORMAT);

    const validated = parseAndValidateRecoveryFile(exported.content);
    expect(validated.keyId).toBe(exported.keyId);

    // Tamper keyHex -> checksum mismatch rejected
    const tampered = JSON.stringify({
      ...parsedJson,
      keyHex: '0'.repeat(64),
    });
    expect(() => parseAndValidateRecoveryFile(tampered)).toThrow(/checksum mismatch/i);
  });

  it('exports password-protected backup and restores matching key against encrypted DB secret', async () => {
    const keyMaterial = loadOrInitializeMasterKey(tmpDir);
    const { getDb } = await import('@/server/database/client');
    const { cloudflareConnections } = await import('@/server/database/schema');

    const db = getDb();
    db.insert(cloudflareConnections)
      .values({
        id: 'conn-recovery-test',
        label: 'Recovery Test',
        authMethod: 'api_token',
        encryptedApiToken: encryptSecret('cfut_recovery_check', {
          keyMaterial,
          aad: 'cloudflare_connections:conn-recovery-test:api_token',
        }),
        status: 'active',
      })
      .run();

    const encBackup = exportRecoveryKeyFile({
      mode: 'encrypted_backup',
      passphrase: 'StrongRecoveryPassphrase!2027',
      customDataDir: tmpDir,
    });

    // Wrong passphrase rejected
    expect(() =>
      parseAndValidateRecoveryFile(encBackup.content, 'wrong-passphrase-value'),
    ).toThrow();

    // Valid restore succeeds and verifies existing encrypted credential
    const restored = restoreEncryptionKeyFromFile({
      fileContent: encBackup.content,
      passphrase: 'StrongRecoveryPassphrase!2027',
      customDataDir: tmpDir,
    });
    expect(restored.keyId).toBe(encBackup.keyId);
    expect(restored.verifiedExistingSecrets).toBe(true);

    // Mismatched recovery key refused when encrypted data exists
    const fakeKeyHex = 'a'.repeat(64);
    const crypto = await import('node:crypto');
    const fakeKeyId = crypto.createHash('sha256').update(Buffer.from(fakeKeyHex, 'hex')).digest('hex').slice(0, 16);
    const fakeChecksum = crypto.createHash('sha256').update(`${fakeKeyId}:${fakeKeyHex}`).digest('hex');
    const fakeFile = JSON.stringify({
      format: RECOVERY_FILE_FORMAT,
      keyId: fakeKeyId,
      keyHex: fakeKeyHex,
      checksumSha256: fakeChecksum,
    });
    expect(() =>
      restoreEncryptionKeyFromFile({ fileContent: fakeFile, customDataDir: tmpDir }),
    ).toThrow(/does not match existing encrypted credentials/i);
  });
});

describe('Tunnel authentication error diagnostics (CF_10000 / 403 / 401 regression)', () => {
  it('explains missing Zone → DNS → Edit permission on dns_records.create CF_10000 error', () => {
    const err = new CloudflareApiError(
      'Authentication error',
      'CF_10000',
      403,
      [{ code: 10000, message: 'Authentication error' }],
      'ray-abc',
      false,
      'log-uuid-123',
    );
    const formatted = formatActionableCloudflareError(err, {
      operation: 'dns_records.create',
      accountName: 'My Account',
      domainName: 'example.com',
    });
    expect(formatted.httpStatus).toBe(403);
    expect(formatted.cloudflareCode).toBe('CF_10000');
    expect(formatted.missingPermission).toBe('Zone → DNS → Edit');
    expect(formatted.apiLogId).toBe('log-uuid-123');
    expect(formatted.summary).toContain('Zone → DNS → Edit');
    expect(formatted.summary).toContain('example.com');
    expect(formatted.summary).toContain('My Account');
    expect(formatted.summary).toContain('log-uuid-123');
  });

  it('explains HTTP 401 invalid/expired token clearly', () => {
    const err = new CloudflareApiError('Invalid access token', 'HTTP_401', 401);
    const formatted = formatActionableCloudflareError(err, {
      operation: 'tunnels.create',
      accountName: 'Dev Account',
    });
    expect(formatted.summary).toMatch(/invalid or expired/i);
  });
});

describe('Factory reset & safe legacy data directory', () => {
  it('resets isolated temp app data while preserving bin and backups when requested', () => {
    const resetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-reset-'));
    try {
      fs.mkdirSync(path.join(resetDir, 'database'), { recursive: true });
      fs.mkdirSync(path.join(resetDir, 'credentials'), { recursive: true });
      fs.mkdirSync(path.join(resetDir, 'bin'), { recursive: true });
      fs.mkdirSync(path.join(resetDir, 'backups'), { recursive: true });
      fs.writeFileSync(path.join(resetDir, 'database', 'connect.sqlite'), 'db');
      fs.writeFileSync(path.join(resetDir, 'credentials', 'master.key'), 'key');
      fs.writeFileSync(path.join(resetDir, 'bin', 'cloudflared'), 'bin');
      fs.writeFileSync(path.join(resetDir, 'backups', 'b1.sqlite'), 'bak');

      const report = performFactoryReset({
        customDataDir: resetDir,
        includeBinaries: false,
        includeBackups: false,
        stopProcesses: false,
        reinitialize: true,
      });

      expect(report.removedEntries).toContain('database');
      expect(report.removedEntries).toContain('credentials');
      expect(report.preservedEntries).toContain('bin');
      expect(report.preservedEntries).toContain('backups');
      expect(fs.existsSync(path.join(resetDir, 'bin', 'cloudflared'))).toBe(true);
      expect(fs.existsSync(path.join(resetDir, 'backups', 'b1.sqlite'))).toBe(true);
      expect(fs.existsSync(path.join(resetDir, 'database', 'connect.sqlite'))).toBe(false);
    } finally {
      fs.rmSync(resetDir, { recursive: true, force: true });
    }
  });

  it('respects CONNECT_DATA_DIR override', () => {
    expect(resolveDefaultDataDir()).toBe(path.resolve(tmpDir));
  });
});
