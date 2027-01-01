import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { revokeSession } from '@/server/auth/service';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { sessions } from '@/server/database/schema';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const rows = db
    .select({
      id: sessions.id,
      ipAddress: sessions.ipAddress,
      userAgent: sessions.userAgent,
      rememberMe: sessions.rememberMe,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
      createdAt: sessions.createdAt,
    })
    .from(sessions)
    .where(eq(sessions.userId, auth.session.user.id))
    .orderBy(desc(sessions.createdAt))
    .limit(50)
    .all();

  return jsonOk({
    currentSessionId: auth.session.sessionId,
    sessions: rows,
  });
}

export async function DELETE(req: Request) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const parsed = z.object({ sessionId: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Valid sessionId required.', 400);
  }
  const { db } = ensureDatabaseReady();
  const target = db
    .select()
    .from(sessions)
    .where(eq(sessions.id, parsed.data.sessionId))
    .get();
  if (!target || target.userId !== auth.session.user.id) {
    return jsonError('NOT_FOUND', 'Session not found.', 404);
  }
  if (!target.revokedAt) {
    revokeSession(target.id);
  }
  return jsonOk({ revoked: true });
}
