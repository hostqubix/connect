import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { verifyPassword } from '@/server/auth/password';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { users } from '@/server/database/schema';
import {
  exportRecoveryKeyFile,
  getEncryptionKeyOverview,
  restoreEncryptionKeyFromFile,
} from '@/server/encryption/recovery';
import { logAudit } from '@/server/logging/logger';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'credentials.manage', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const overview = getEncryptionKeyOverview();
  // Never returns plaintext encryption key material
  return jsonOk(overview);
}

const exportSchema = z.object({
  action: z.enum(['export_recovery', 'export_encrypted_backup']),
  password: z.string().min(1, 'Administrator password is required.'),
  passphrase: z.string().optional(),
});

const restoreSchema = z.object({
  action: z.literal('restore_key'),
  password: z.string().min(1, 'Administrator password is required.'),
  fileContent: z.string().min(10, 'Recovery file content is required.'),
  passphrase: z.string().optional(),
});

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'credentials.manage' });
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => null);
  const action = (raw as { action?: string } | null)?.action;

  const { db } = ensureDatabaseReady();
  const userRow = db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, auth.session.user.id))
    .get();

  if (!userRow) {
    return jsonError('UNAUTHORIZED', 'User account not found.', 401);
  }

  if (action === 'export_recovery' || action === 'export_encrypted_backup') {
    const parsed = exportSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid export request.', 400);
    }

    const passwordOk = await verifyPassword(userRow.passwordHash, parsed.data.password);
    if (!passwordOk) {
      logAudit({
        userId: auth.session.user.id,
        action: 'encryption_key.export_denied',
        resourceType: 'encryption_key',
        outcome: 'denied',
        metadata: { mode: parsed.data.action, reason: 'invalid_password' },
      });
      return jsonError('INVALID_PASSWORD', 'Administrator password is incorrect.', 403);
    }

    try {
      const mode =
        parsed.data.action === 'export_encrypted_backup' ? 'encrypted_backup' : 'raw_recovery';
      const exported = exportRecoveryKeyFile({
        mode,
        passphrase: parsed.data.passphrase,
      });

      logAudit({
        userId: auth.session.user.id,
        action: `encryption_key.${mode}`,
        resourceType: 'encryption_key',
        resourceId: exported.keyId,
        outcome: 'success',
        metadata: { filename: exported.filename, checksumSha256: exported.checksumSha256 },
        failClosed: true,
      });

      return new NextResponse(exported.content, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="${exported.filename}"`,
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'Pragma': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      return jsonError('EXPORT_FAILED', (err as Error).message, 400);
    }
  }

  if (action === 'restore_key') {
    const parsed = restoreSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid restore payload.', 400);
    }

    const passwordOk = await verifyPassword(userRow.passwordHash, parsed.data.password);
    if (!passwordOk) {
      return jsonError('INVALID_PASSWORD', 'Administrator password is incorrect.', 403);
    }

    try {
      const result = restoreEncryptionKeyFromFile({
        fileContent: parsed.data.fileContent,
        passphrase: parsed.data.passphrase,
      });
      logAudit({
        userId: auth.session.user.id,
        action: 'encryption_key.restored',
        resourceType: 'encryption_key',
        resourceId: result.keyId,
        outcome: 'success',
        metadata: { verifiedExistingSecrets: result.verifiedExistingSecrets },
        failClosed: true,
      });
      return jsonOk(result);
    } catch (err) {
      return jsonError('RESTORE_FAILED', (err as Error).message, 400);
    }
  }

  return jsonError('INVALID_ACTION', 'Unsupported encryption key action.', 400);
}
