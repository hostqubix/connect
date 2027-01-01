import { and, desc, eq, like, sql } from 'drizzle-orm';
import { jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { apiRequestAttempts, apiRequestLogs } from '@/server/database/schema';
import { escapeSqlLikePattern } from '@/server/security/validation';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const url = new URL(req.url);
  const id = url.searchParams.get('id');

  if (id) {
    const log = db.select().from(apiRequestLogs).where(eq(apiRequestLogs.id, id)).get();
    if (!log) return jsonOk({ log: null, attempts: [] });
    const attempts = db
      .select()
      .from(apiRequestAttempts)
      .where(eq(apiRequestAttempts.apiRequestLogId, id))
      .all();
    return jsonOk({ log, attempts });
  }

  const page = Math.max(1, Number(url.searchParams.get('page') || 1));
  const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize') || 25)));
  const status = url.searchParams.get('status');
  const method = url.searchParams.get('method');
  const search = url.searchParams.get('q');

  const conditions = [];
  if (status && status !== 'all') conditions.push(eq(apiRequestLogs.status, status));
  if (method && method !== 'all') conditions.push(eq(apiRequestLogs.method, method.toUpperCase()));
  if (search) conditions.push(like(apiRequestLogs.endpoint, `%${escapeSqlLikePattern(search)}%`));

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const rows = db
    .select({
      id: apiRequestLogs.id,
      requestId: apiRequestLogs.requestId,
      correlationId: apiRequestLogs.correlationId,
      operation: apiRequestLogs.operation,
      method: apiRequestLogs.method,
      endpoint: apiRequestLogs.endpoint,
      responseStatus: apiRequestLogs.responseStatus,
      durationMs: apiRequestLogs.durationMs,
      status: apiRequestLogs.status,
      attemptCount: apiRequestLogs.attemptCount,
      isRateLimited: apiRequestLogs.isRateLimited,
      source: apiRequestLogs.source,
      errorCode: apiRequestLogs.errorCode,
      errorMessage: apiRequestLogs.errorMessage,
      cloudflareRayId: apiRequestLogs.cloudflareRayId,
      createdAt: apiRequestLogs.createdAt,
    })
    .from(apiRequestLogs)
    .where(whereClause)
    .orderBy(desc(apiRequestLogs.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .all();

  const totalRow = db
    .select({ cnt: sql<number>`count(*)` })
    .from(apiRequestLogs)
    .where(whereClause)
    .get();

  const summary = db
    .select({
      total: sql<number>`count(*)`,
      success: sql<number>`sum(case when ${apiRequestLogs.status} = 'success' then 1 else 0 end)`,
      failed: sql<number>`sum(case when ${apiRequestLogs.status} in ('failed','timeout','interrupted') then 1 else 0 end)`,
      rateLimited: sql<number>`sum(case when ${apiRequestLogs.isRateLimited} = 1 then 1 else 0 end)`,
      avgDurationMs: sql<number | null>`avg(${apiRequestLogs.durationMs})`,
    })
    .from(apiRequestLogs)
    .get();

  return jsonOk({
    logs: rows,
    pagination: { page, pageSize, total: Number(totalRow?.cnt ?? 0) },
    summary: {
      total: Number(summary?.total ?? 0),
      success: Number(summary?.success ?? 0),
      failed: Number(summary?.failed ?? 0),
      rateLimited: Number(summary?.rateLimited ?? 0),
      avgDurationMs: summary?.avgDurationMs ? Math.round(summary.avgDurationMs) : null,
    },
  });
}
