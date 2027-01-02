import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { eq } from 'drizzle-orm';
import {
  checkDatabaseIntegrity,
  checkpointWal,
  getDatabaseFileSizeBytes,
} from '@/server/database/client';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { backups, logRetentionPolicies, storageStatistics } from '@/server/database/schema';
import { ensureAppDirectories, getAppPaths, getDirectorySizeBytes, resolveSafeChildPath } from '@/server/storage/paths';

const CATEGORY_TABLE_MAP: Record<string, { table: string; dateColumn: string }> = {
  cloudflare_api_logs: { table: 'api_request_logs', dateColumn: 'created_at' },
  api_request_attempts: { table: 'api_request_attempts', dateColumn: 'started_at' },
  traffic_metadata: { table: 'traffic_requests', dateColumn: 'created_at' },
  traffic_request_payloads: { table: 'traffic_payloads', dateColumn: 'created_at' },
  traffic_response_payloads: { table: 'traffic_payloads', dateColumn: 'created_at' },
  health_check_results: { table: 'health_check_results', dateColumn: 'created_at' },
  health_incidents: { table: 'health_incidents', dateColumn: 'started_at' },
  traffic_aggregates: { table: 'traffic_minute_statistics', dateColumn: 'created_at' },
  synchronization_logs: { table: 'synchronization_runs', dateColumn: 'started_at' },
  application_logs: { table: 'application_logs', dateColumn: 'created_at' },
  connector_logs: { table: 'connector_logs', dateColumn: 'created_at' },
  process_logs: { table: 'process_logs', dateColumn: 'created_at' },
  installation_logs: { table: 'installation_logs', dateColumn: 'created_at' },
  authentication_logs: { table: 'authentication_logs', dateColumn: 'created_at' },
  security_logs: { table: 'security_logs', dateColumn: 'created_at' },
  audit_logs: { table: 'audit_logs', dateColumn: 'created_at' },
  mail_messages: { table: 'mail_messages', dateColumn: 'received_at' },
};

export function collectStorageOverview() {
  const { sqlite, db } = ensureDatabaseReady();
  const paths = getAppPaths();

  const tables = [
    'api_request_logs',
    'api_request_attempts',
    'traffic_requests',
    'traffic_payloads',
    'health_check_results',
    'health_incidents',
    'application_logs',
    'audit_logs',
    'authentication_logs',
    'security_logs',
    'connector_logs',
    'process_logs',
    'installation_logs',
    'synchronization_runs',
    'mail_messages',
    'mail_attachments',
    'mail_events',
  ];

  const tableCounts: Array<{ table: string; rowCount: number }> = [];
  for (const t of tables) {
    try {
      const row = sqlite.prepare(`SELECT COUNT(*) as cnt FROM "${t}"`).get() as { cnt: number };
      tableCounts.push({ table: t, rowCount: row.cnt });
      db.insert(storageStatistics)
        .values({
          id: crypto.randomUUID(),
          category: t,
          rowCount: row.cnt,
          sizeBytes: 0,
        })
        .run();
    } catch {
      // ignore
    }
  }

  const dbSizeBytes = getDatabaseFileSizeBytes();
  const backupsSizeBytes = getDirectorySizeBytes(paths.backupsDir);
  const logsSizeBytes = getDirectorySizeBytes(paths.logsDir);
  const payloadsSizeBytes = getDirectorySizeBytes(paths.payloadsDir);
  const integrity = checkDatabaseIntegrity(sqlite);

  return {
    dataDir: paths.root,
    databaseFile: paths.databaseFile,
    dbSizeBytes,
    backupsSizeBytes,
    logsSizeBytes,
    payloadsSizeBytes,
    totalSizeBytes: dbSizeBytes + backupsSizeBytes + logsSizeBytes + payloadsSizeBytes,
    integrityOk: integrity.ok,
    integrityResult: integrity.result,
    tableCounts,
  };
}

export function runRetentionCleanup(): { deletedByCategory: Record<string, number>; totalDeleted: number } {
  const { db, sqlite } = ensureDatabaseReady();
  const policies = db.select().from(logRetentionPolicies).all();
  const deletedByCategory: Record<string, number> = {};
  let totalDeleted = 0;

  // Cleanup payloads first (lower priority than audit/security logs)
  const sorted = [...policies].sort((a, b) => {
    const aIsPayload = a.category.includes('payload') ? 0 : 1;
    const bIsPayload = b.category.includes('payload') ? 0 : 1;
    return aIsPayload - bIsPayload;
  });

  for (const policy of sorted) {
    if (!policy.enabled) continue;
    const cutoff = new Date(Date.now() - policy.retentionDays * 86_400_000).toISOString();
    let deleted = 0;

    const batchDelete = (sqlStr: string, params: unknown[]): number => {
      let total = 0;
      while (true) {
        const res = sqlite.prepare(sqlStr).run(...params);
        total += res.changes;
        if (res.changes < 500) break;
      }
      return total;
    };

    if (policy.category === 'traffic_request_payloads') {
      deleted = batchDelete(
        "DELETE FROM traffic_payloads WHERE id IN (SELECT id FROM traffic_payloads WHERE payload_type = 'request' AND created_at < ? LIMIT 500)",
        [cutoff],
      );
    } else if (policy.category === 'traffic_response_payloads') {
      deleted = batchDelete(
        "DELETE FROM traffic_payloads WHERE id IN (SELECT id FROM traffic_payloads WHERE payload_type = 'response' AND created_at < ? LIMIT 500)",
        [cutoff],
      );
    } else if (policy.category === 'health_check_payloads') {
      deleted = batchDelete(
        'UPDATE health_check_results SET sanitized_response_body = NULL WHERE id IN (SELECT id FROM health_check_results WHERE sanitized_response_body IS NOT NULL AND created_at < ? LIMIT 500)',
        [cutoff],
      );
    } else {
      const mapping = CATEGORY_TABLE_MAP[policy.category];
      if (!mapping) continue;
      deleted = batchDelete(
        `DELETE FROM "${mapping.table}" WHERE rowid IN (SELECT rowid FROM "${mapping.table}" WHERE "${mapping.dateColumn}" < ? LIMIT 500)`,
        [cutoff],
      );
    }

    deletedByCategory[policy.category] = deleted;
    totalDeleted += deleted;

    db.update(logRetentionPolicies)
      .set({
        lastCleanupAt: new Date().toISOString(),
        lastDeletedCount: deleted,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(logRetentionPolicies.category, policy.category))
      .run();
  }

  return { deletedByCategory, totalDeleted };
}

/**
 * Performs a WAL-consistent SQLite backup using better-sqlite3's native backup API.
 * Never copies raw live WAL database files unsafely.
 */
export async function createConsistentBackup(params: {
  name?: string;
  notes?: string;
  createdBy?: string | null;
} = {}): Promise<{
  id: string;
  name: string;
  filePath: string;
  sizeBytes: number;
  checksumSha256: string;
}> {
  const { sqlite, db } = ensureDatabaseReady();
  const paths = ensureAppDirectories();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const id = crypto.randomUUID();
  const baseName = params.name?.trim() || `backup-${timestamp}`;
  const sanitizedBase = baseName.replace(/[^a-zA-Z0-9_-]/g, '_');
  let safeFileName = `${sanitizedBase}.sqlite`;
  let destPath = resolveSafeChildPath(paths.backupsDir, safeFileName);
  // Prevent overwriting existing backup files on same-second / repeated names
  if (fs.existsSync(destPath)) {
    safeFileName = `${sanitizedBase}-${id.slice(0, 8)}.sqlite`;
    destPath = resolveSafeChildPath(paths.backupsDir, safeFileName);
  }
  const name = safeFileName.replace(/\.sqlite$/, '');

  checkpointWal('PASSIVE', sqlite);
  await sqlite.backup(destPath);

  // Verify SQLite integrity of the backup archive immediately after writing
  const verifyDb = new Database(destPath, { readonly: true });
  try {
    const check = verifyDb.pragma('integrity_check', { simple: true });
    if (check !== 'ok') {
      fs.rmSync(destPath, { force: true });
      throw new Error(`Backup integrity check failed: ${String(check)}`);
    }
  } finally {
    verifyDb.close();
  }

  const fileBuf = fs.readFileSync(destPath);
  const checksumSha256 = crypto.createHash('sha256').update(fileBuf).digest('hex');
  const sizeBytes = fileBuf.length;

  db.insert(backups)
    .values({
      id,
      name,
      filePath: destPath,
      sizeBytes,
      checksumSha256,
      isEncrypted: false,
      includesPayloads: true,
      status: 'completed',
      notes: params.notes ?? null,
      createdBy: params.createdBy ?? null,
    })
    .run();

  return { id, name, filePath: destPath, sizeBytes, checksumSha256 };
}

export function verifyBackupChecksum(backupId: string): {
  ok: boolean;
  expected: string;
  actual: string | null;
  exists: boolean;
} {
  const { db } = ensureDatabaseReady();
  const b = db.select().from(backups).where(eq(backups.id, backupId)).get();
  if (!b) throw new Error('Backup record not found.');
  if (!fs.existsSync(b.filePath)) {
    return { ok: false, expected: b.checksumSha256, actual: null, exists: false };
  }
  const actual = crypto.createHash('sha256').update(fs.readFileSync(b.filePath)).digest('hex');
  const ok = actual === b.checksumSha256;
  if (ok) {
    db.update(backups).set({ status: 'verified' }).where(eq(backups.id, backupId)).run();
  }
  return { ok, expected: b.checksumSha256, actual, exists: true };
}

export function optimizeDatabase(): { ok: boolean; integrity: string; vacuumed: boolean } {
  const { sqlite } = ensureDatabaseReady();
  checkpointWal('TRUNCATE', sqlite);
  sqlite.exec('PRAGMA optimize;');
  sqlite.exec('VACUUM;');
  const integrity = checkDatabaseIntegrity(sqlite);
  return { ok: integrity.ok, integrity: integrity.result, vacuumed: true };
}

export async function restoreConsistentBackup(backupIdOrPath: string): Promise<{
  ok: boolean;
  restoredFrom: string;
  recoveryBackupPath: string;
}> {
  const { db, sqlite } = ensureDatabaseReady();
  const paths = ensureAppDirectories();

  let sourcePath = backupIdOrPath;
  const byId = db.select().from(backups).where(eq(backups.id, backupIdOrPath)).get();
  if (byId) {
    sourcePath = byId.filePath;
    const verify = verifyBackupChecksum(byId.id);
    if (!verify.ok) {
      throw new Error('Backup checksum verification failed; refusing to restore.');
    }
  } else {
    sourcePath = resolveSafeChildPath(paths.backupsDir, backupIdOrPath);
  }

  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Backup file not found: ${sourcePath}`);
  }

  // Validate SQLite integrity of backup before modifying active database
  const testDb = new Database(sourcePath, { readonly: true });
  try {
    const check = testDb.pragma('integrity_check', { simple: true });
    if (check !== 'ok') {
      throw new Error(`Backup SQLite integrity check failed: ${String(check)}`);
    }
  } finally {
    testDb.close();
  }

  // Create safety recovery backup before destructive restore
  const recovery = await createConsistentBackup({
    name: `pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    notes: `Automatic recovery backup before restoring ${sourcePath}`,
  });

  // Restore via SQLite backup API from source backup into live database file
  const srcDb = new Database(sourcePath, { readonly: true });
  try {
    await srcDb.backup(paths.databaseFile);
  } finally {
    srcDb.close();
  }

  checkpointWal('PASSIVE', sqlite);
  return { ok: true, restoredFrom: sourcePath, recoveryBackupPath: recovery.filePath };
}

export function deleteBackupRecord(backupId: string): boolean {
  const { db } = ensureDatabaseReady();
  const b = db.select().from(backups).where(eq(backups.id, backupId)).get();
  if (!b) return false;
  if (fs.existsSync(b.filePath)) {
    fs.rmSync(b.filePath, { force: true });
  }
  db.delete(backups).where(eq(backups.id, backupId)).run();
  return true;
}
