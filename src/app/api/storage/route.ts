import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { getMasterKeyStatus } from '@/server/encryption/key-store';
import { backups, logRetentionPolicies } from '@/server/database/schema';
import { logAudit } from '@/server/logging/logger';
import {
  collectStorageOverview,
  createConsistentBackup,
  runRetentionCleanup,
  verifyBackupChecksum,
} from '@/server/storage/maintenance';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const overview = collectStorageOverview();
  const retentionPolicies = db.select().from(logRetentionPolicies).all();
  const backupList = db.select().from(backups).orderBy(desc(backups.createdAt)).all();
  const encryption = getMasterKeyStatus();

  return jsonOk({ overview, retentionPolicies, backups: backupList, encryption });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'backups.manage' });
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => null);
  const action = (raw as { action?: string } | null)?.action;
  const { db } = ensureDatabaseReady();

  if (action === 'update_retention') {
    const p = z
      .object({
        category: z.string(),
        retentionDays: z.coerce.number().int().min(1).max(3650),
        enabled: z.boolean().default(true),
      })
      .safeParse(raw);
    if (!p.success) return jsonError('VALIDATION_ERROR', 'Invalid retention update.', 400);

    db.update(logRetentionPolicies)
      .set({
        retentionDays: p.data.retentionDays,
        enabled: p.data.enabled,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(logRetentionPolicies.category, p.data.category))
      .run();
    return jsonOk({ updated: true });
  }

  if (action === 'run_cleanup') {
    const res = runRetentionCleanup();
    logAudit({
      userId: auth.session.user.id,
      action: 'storage.retention_cleanup',
      resourceType: 'storage',
      metadata: res,
    });
    return jsonOk(res);
  }

  if (action === 'create_backup') {
    const p = z.object({ name: z.string().max(80).optional(), notes: z.string().max(300).optional() }).safeParse(raw);
    const created = await createConsistentBackup({
      name: p.success ? p.data.name : undefined,
      notes: p.success ? p.data.notes : undefined,
      createdBy: auth.session.user.id,
    });
    logAudit({
      userId: auth.session.user.id,
      action: 'backup.created',
      resourceType: 'backup',
      resourceId: created.id,
      failClosed: true,
    });
    return jsonOk(created, {}, 201);
  }

  if (action === 'verify_backup') {
    const p = z.object({ backupId: z.string().uuid() }).safeParse(raw);
    if (!p.success) return jsonError('VALIDATION_ERROR', 'Valid backupId required.', 400);
    return jsonOk(verifyBackupChecksum(p.data.backupId));
  }

  return jsonError('INVALID_ACTION', 'Unsupported storage action.', 400);
}
