import crypto from 'node:crypto';
import fs from 'node:fs';
import { eq } from 'drizzle-orm';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  applicationRuntimeState,
  cloudflareConnections,
  encryptionKeyMetadata,
} from '@/server/database/schema';
import {
  clearKeyCache,
  loadOrInitializeMasterKey,
  type StoredKeyMaterial,
} from './key-store';
import {
  createKeyExportBundle,
  decryptSecret,
  restoreKeyFromExportBundle,
  sha256Hex,
} from './service';
import { ensureAppDirectories, writeProtectedFile } from '@/server/storage/paths';

export const RECOVERY_FILE_FORMAT = 'connect-recovery-key-v1';

export interface EncryptionKeyStatus {
  initialized: boolean;
  keyId: string | null;
  source: string;
  createdAt: string | null;
  lastBackedUpAt: string | null;
  backupCount: number;
  hasEncryptedData: boolean;
}

export function getEncryptionKeyOverview(customDataDir?: string): EncryptionKeyStatus {
  const { db } = ensureDatabaseReady();
  const meta = db
    .select()
    .from(encryptionKeyMetadata)
    .where(eq(encryptionKeyMetadata.isActive, true))
    .get();

  const backupState = db
    .select()
    .from(applicationRuntimeState)
    .where(eq(applicationRuntimeState.key, 'encryption_key_backup_status'))
    .get();

  let lastBackedUpAt: string | null = null;
  let backupCount = 0;
  if (backupState) {
    try {
      const parsed = JSON.parse(backupState.valueJson) as {
        lastBackedUpAt?: string;
        backupCount?: number;
      };
      lastBackedUpAt = parsed.lastBackedUpAt ?? null;
      backupCount = parsed.backupCount ?? 0;
    } catch {
      // ignore malformed state
    }
  }

  const conns = db.select({ id: cloudflareConnections.id }).from(cloudflareConnections).limit(1).all();

  if (customDataDir) {
    const material = loadOrInitializeMasterKey(customDataDir);
    return {
      initialized: true,
      keyId: material.keyId,
      source: material.source,
      createdAt: meta?.createdAt ?? null,
      lastBackedUpAt,
      backupCount,
      hasEncryptedData: conns.length > 0,
    };
  }

  return {
    initialized: Boolean(meta),
    keyId: meta?.keyId ?? null,
    source: meta?.storageSource ?? 'missing',
    createdAt: meta?.createdAt ?? null,
    lastBackedUpAt,
    backupCount,
    hasEncryptedData: conns.length > 0,
  };
}

function recordKeyBackupTimestamp(): void {
  const { db } = ensureDatabaseReady();
  const existing = db
    .select()
    .from(applicationRuntimeState)
    .where(eq(applicationRuntimeState.key, 'encryption_key_backup_status'))
    .get();

  let count = 0;
  if (existing) {
    try {
      count = (JSON.parse(existing.valueJson) as { backupCount?: number }).backupCount ?? 0;
    } catch {
      count = 0;
    }
  }
  const now = new Date().toISOString();
  db.insert(applicationRuntimeState)
    .values({
      key: 'encryption_key_backup_status',
      valueJson: JSON.stringify({ lastBackedUpAt: now, backupCount: count + 1 }),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: applicationRuntimeState.key,
      set: {
        valueJson: JSON.stringify({ lastBackedUpAt: now, backupCount: count + 1 }),
        updatedAt: now,
      },
    })
    .run();
}

export function exportRecoveryKeyFile(params: {
  mode: 'raw_recovery' | 'encrypted_backup';
  passphrase?: string;
  customDataDir?: string;
  recordBackup?: boolean;
}): { filename: string; content: string; keyId: string; checksumSha256: string } {
  const material = loadOrInitializeMasterKey(params.customDataDir);
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  if (params.mode === 'encrypted_backup') {
    if (!params.passphrase || params.passphrase.length < 12) {
      throw new Error('Backup passphrase must be at least 12 characters long.');
    }
    const bundle = createKeyExportBundle(material, params.passphrase);
    const wrapped = JSON.stringify(
      {
        format: 'connect-key-backup-encrypted-v1',
        application: 'Connect',
        keyId: material.keyId,
        exportedAt: new Date().toISOString(),
        checksumSha256: sha256Hex(bundle),
        bundle: JSON.parse(bundle),
      },
      null,
      2,
    );
    if (params.recordBackup !== false) recordKeyBackupTimestamp();
    return {
      filename: `connect-encryption-backup-${material.keyId}-${ts}.json`,
      content: wrapped,
      keyId: material.keyId,
      checksumSha256: sha256Hex(wrapped),
    };
  }

  const innerPayload = {
    format: RECOVERY_FILE_FORMAT,
    application: 'Connect',
    algorithm: 'aes-256-gcm',
    keyId: material.keyId,
    keyHex: material.key.toString('hex'),
    exportedAt: new Date().toISOString(),
    warning:
      'Keep this recovery key file offline and strictly private. Anyone with this file can decrypt stored Connect credentials.',
  };
  const checksum = sha256Hex(`${innerPayload.keyId}:${innerPayload.keyHex}`);
  const content = JSON.stringify({ ...innerPayload, checksumSha256: checksum }, null, 2);

  if (params.recordBackup !== false) recordKeyBackupTimestamp();
  return {
    filename: `connect-recovery-key-${material.keyId}-${ts}.json`,
    content,
    keyId: material.keyId,
    checksumSha256: checksum,
  };
}

export function parseAndValidateRecoveryFile(
  fileContent: string,
  passphrase?: string,
): { key: Buffer; keyId: string } {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fileContent) as Record<string, unknown>;
  } catch {
    throw new Error('Recovery file is not valid JSON.');
  }

  if (parsed.format === 'connect-key-backup-encrypted-v1') {
    if (!passphrase) {
      throw new Error('Passphrase is required to decrypt this password-protected key backup.');
    }
    const innerBundleStr = JSON.stringify(parsed.bundle);
    if (
      typeof parsed.checksumSha256 === 'string' &&
      sha256Hex(innerBundleStr) !== parsed.checksumSha256
    ) {
      throw new Error('Backup integrity check failed: checksum mismatch.');
    }
    const key = restoreKeyFromExportBundle(innerBundleStr, passphrase);
    const keyId = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
    return { key, keyId };
  }

  if (parsed.format === 'hostqubix-key-backup-v1') {
    if (!passphrase) {
      throw new Error('Passphrase is required to decrypt this legacy key backup.');
    }
    const key = restoreKeyFromExportBundle(fileContent, passphrase);
    const keyId = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
    return { key, keyId };
  }

  if (parsed.format === RECOVERY_FILE_FORMAT) {
    const keyHex = parsed.keyHex;
    const keyId = parsed.keyId;
    const checksum = parsed.checksumSha256;
    if (typeof keyHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(keyHex)) {
      throw new Error('Recovery file does not contain a valid 256-bit key.');
    }
    if (typeof keyId !== 'string' || typeof checksum !== 'string') {
      throw new Error('Recovery file is missing keyId or integrity checksum.');
    }
    const expectedChecksum = sha256Hex(`${keyId}:${keyHex}`);
    if (expectedChecksum !== checksum) {
      throw new Error('Recovery file integrity check failed: checksum mismatch.');
    }
    const key = Buffer.from(keyHex, 'hex');
    const derivedKeyId = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
    if (derivedKeyId !== keyId) {
      throw new Error('Recovery file integrity check failed: key identifier mismatch.');
    }
    return { key, keyId: derivedKeyId };
  }

  throw new Error(`Unsupported recovery file format: ${String(parsed.format ?? 'unknown')}`);
}

export function restoreEncryptionKeyFromFile(params: {
  fileContent: string;
  passphrase?: string;
  customDataDir?: string;
}): { keyId: string; verifiedExistingSecrets: boolean } {
  const { key, keyId } = parseAndValidateRecoveryFile(params.fileContent, params.passphrase);
  const candidate: StoredKeyMaterial = { key, keyId, source: 'key-file' };

  const { db } = ensureDatabaseReady();
  const conn = db.select().from(cloudflareConnections).limit(1).get();
  let verifiedExistingSecrets = false;

  if (conn) {
    const envelope = conn.encryptedApiToken || conn.encryptedAccessToken;
    const aad = conn.encryptedApiToken
      ? `cloudflare_connections:${conn.id}:api_token`
      : `cloudflare_connections:${conn.id}:access`;
    if (envelope) {
      try {
        decryptSecret(envelope, { keyMaterial: candidate, aad });
        verifiedExistingSecrets = true;
      } catch {
        throw new Error(
          'This recovery key does not match existing encrypted credentials in the database. Refusing to overwrite the active key.',
        );
      }
    }
  }

  const paths = ensureAppDirectories(params.customDataDir);
  if (fs.existsSync(paths.keyFile)) {
    const prev = loadOrInitializeMasterKey(params.customDataDir);
    if (prev.keyId !== keyId) {
      writeProtectedFile(`${paths.keyFile}.${prev.keyId}.bak`, `${prev.key.toString('hex')}\n`);
    }
  }
  writeProtectedFile(paths.keyFile, `${key.toString('hex')}\n`);
  clearKeyCache();

  db.update(encryptionKeyMetadata)
    .set({ isActive: false })
    .where(eq(encryptionKeyMetadata.isActive, true))
    .run();

  db.insert(encryptionKeyMetadata)
    .values({
      keyId,
      algorithm: 'aes-256-gcm',
      storageSource: 'key-file',
      isActive: true,
    })
    .onConflictDoUpdate({
      target: encryptionKeyMetadata.keyId,
      set: { isActive: true, storageSource: 'key-file' },
    })
    .run();

  return { keyId, verifiedExistingSecrets };
}
