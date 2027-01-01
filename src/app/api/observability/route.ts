import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  applicationLogs,
  auditLogs,
  authenticationLogs,
  connectorLogs,
  installationLogs,
  notifications,
  processLogs,
  securityLogs,
  synchronizationRuns,
  systemEvents,
} from '@/server/database/schema';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const category = new URL(req.url).searchParams.get('category') || 'application';
  const limit = Math.min(200, Math.max(1, Number(new URL(req.url).searchParams.get('limit') || 50)));

  switch (category) {
    case 'audit':
      return jsonOk({ logs: db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(limit).all() });
    case 'auth':
      return jsonOk({ logs: db.select().from(authenticationLogs).orderBy(desc(authenticationLogs.createdAt)).limit(limit).all() });
    case 'security':
      return jsonOk({ logs: db.select().from(securityLogs).orderBy(desc(securityLogs.createdAt)).limit(limit).all() });
    case 'connector':
      return jsonOk({ logs: db.select().from(connectorLogs).orderBy(desc(connectorLogs.createdAt)).limit(limit).all() });
    case 'process':
      return jsonOk({ logs: db.select().from(processLogs).orderBy(desc(processLogs.createdAt)).limit(limit).all() });
    case 'installation':
      return jsonOk({ logs: db.select().from(installationLogs).orderBy(desc(installationLogs.createdAt)).limit(limit).all() });
    case 'sync':
      return jsonOk({ logs: db.select().from(synchronizationRuns).orderBy(desc(synchronizationRuns.startedAt)).limit(limit).all() });
    case 'system':
      return jsonOk({ logs: db.select().from(systemEvents).orderBy(desc(systemEvents.createdAt)).limit(limit).all() });
    case 'notifications':
      return jsonOk({ notifications: db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(limit).all() });
    default:
      return jsonOk({ logs: db.select().from(applicationLogs).orderBy(desc(applicationLogs.createdAt)).limit(limit).all() });
  }
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'settings.manage' });
  if (!auth.ok) return auth.response;

  const parsed = z
    .object({ action: z.literal('mark_read'), notificationId: z.string().uuid().optional() })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid request.', 400);

  const { db } = ensureDatabaseReady();
  const now = new Date().toISOString();
  if (parsed.data.notificationId) {
    db.update(notifications)
      .set({ isRead: true, readAt: now })
      .where(eq(notifications.id, parsed.data.notificationId))
      .run();
  } else {
    db.update(notifications).set({ isRead: true, readAt: now }).run();
  }
  return jsonOk({ updated: true });
}
