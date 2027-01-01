import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { clearAuthCookies, jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { verifyPassword } from '@/server/auth/password';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { users } from '@/server/database/schema';
import { logAudit } from '@/server/logging/logger';
import { performFactoryReset } from '@/server/system/reset';

export const runtime = 'nodejs';

const resetSchema = z.object({
  password: z.string().min(1, 'Administrator password is required.'),
  acknowledge: z.literal(true, {
    errorMap: () => ({ message: 'You must acknowledge this destructive action.' }),
  }),
  confirmationPhrase: z.string().refine((v) => v.trim() === 'RESET CONNECT', {
    message: 'Type RESET CONNECT exactly to confirm.',
  }),
  includeBinaries: z.boolean().default(false),
  includeBackups: z.boolean().default(false),
});

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'app.reset' });
  if (!auth.ok) return auth.response;

  const parsed = resetSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid reset confirmation.', 400);
  }

  const { db } = ensureDatabaseReady();
  const userRow = db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, auth.session.user.id))
    .get();

  if (!userRow) {
    return jsonError('UNAUTHORIZED', 'User not found.', 401);
  }

  const passwordOk = await verifyPassword(userRow.passwordHash, parsed.data.password);
  if (!passwordOk) {
    logAudit({
      userId: auth.session.user.id,
      action: 'app.reset_denied',
      resourceType: 'application',
      outcome: 'denied',
      metadata: { reason: 'invalid_password' },
    });
    return jsonError('INVALID_PASSWORD', 'Administrator password is incorrect.', 403);
  }

  try {
    // Perform local factory reset cleanly (stops worker/gateway owned via PM2, wipes DB/keys, reinitializes schema)
    const report = performFactoryReset({
      includeBinaries: parsed.data.includeBinaries,
      includeBackups: parsed.data.includeBackups,
      stopProcesses: false, // keep current web HTTP handler alive to return response & redirect cleanly
      reinitialize: true,
    });

    const response = jsonOk({
      reset: true,
      redirectTo: '/setup',
      removedEntries: report.removedEntries,
      preservedEntries: report.preservedEntries,
    });
    clearAuthCookies(response);
    return response;
  } catch (err) {
    return jsonError('RESET_FAILED', (err as Error).message, 500);
  }
}
