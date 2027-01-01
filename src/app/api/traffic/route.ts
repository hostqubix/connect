import crypto from 'node:crypto';
import { and, desc, eq, isNull, like, sql } from 'drizzle-orm';
import { z } from 'zod';
import { hasPermission } from '@/server/auth/service';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  cloudflareTunnels,
  requestReplays,
  trafficPayloads,
  trafficRequests,
} from '@/server/database/schema';
import { logAudit } from '@/server/logging/logger';
import { redactBodyByContentType, redactHeaders } from '@/server/security/redaction';
import { escapeSqlLikePattern, validateOutboundUrl } from '@/server/security/validation';
import { readDecryptedTrafficPayload } from '@/server/traffic/capture';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const url = new URL(req.url);
  const id = url.searchParams.get('id');

  if (id) {
    const reqRow = db.select().from(trafficRequests).where(eq(trafficRequests.id, id)).get();
    if (!reqRow) return jsonError('NOT_FOUND', 'Traffic request not found.', 404);

    let requestBody: string | null = null;
    let responseBody: string | null = null;
    const includePayloads = url.searchParams.get('includePayloads') === 'true';

    if (includePayloads) {
      if (reqRow.requestBodyReference && hasPermission(auth.session.user, 'traffic.payload.request.view')) {
        requestBody = readDecryptedTrafficPayload(reqRow.requestBodyReference);
        logAudit({
          userId: auth.session.user.id,
          action: 'traffic.payload.request.viewed',
          resourceType: 'traffic_request',
          resourceId: id,
        });
      }
      if (reqRow.responseBodyReference && hasPermission(auth.session.user, 'traffic.payload.response.view')) {
        responseBody = readDecryptedTrafficPayload(reqRow.responseBodyReference);
        logAudit({
          userId: auth.session.user.id,
          action: 'traffic.payload.response.viewed',
          resourceType: 'traffic_request',
          resourceId: id,
        });
      }
    }

    const payloadMeta = db
      .select({
        id: trafficPayloads.id,
        payloadType: trafficPayloads.payloadType,
        contentType: trafficPayloads.contentType,
        originalSizeBytes: trafficPayloads.originalSizeBytes,
        capturedSizeBytes: trafficPayloads.capturedSizeBytes,
        isTruncated: trafficPayloads.isTruncated,
        isRedacted: trafficPayloads.isRedacted,
        captureStatus: trafficPayloads.captureStatus,
      })
      .from(trafficPayloads)
      .where(eq(trafficPayloads.trafficRequestId, id))
      .all();

    return jsonOk({ request: reqRow, payloadMeta, requestBody, responseBody });
  }

  const page = Math.max(1, Number(url.searchParams.get('page') || 1));
  const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize') || 30)));
  const method = url.searchParams.get('method');
  const hostname = url.searchParams.get('hostname');
  const tunnelId = url.searchParams.get('tunnelId');
  const pathSearch = url.searchParams.get('q');
  const statusFilter = url.searchParams.get('status');

  const conditions = [];
  if (method && method !== 'all') conditions.push(eq(trafficRequests.method, method.toUpperCase()));
  if (hostname) conditions.push(eq(trafficRequests.hostname, hostname));
  if (tunnelId && tunnelId !== 'all') {
    if (tunnelId === 'unmatched') {
      conditions.push(isNull(trafficRequests.tunnelId));
    } else {
      conditions.push(eq(trafficRequests.tunnelId, tunnelId));
    }
  }
  if (pathSearch) conditions.push(like(trafficRequests.path, `%${escapeSqlLikePattern(pathSearch)}%`));
  if (statusFilter === 'errors') conditions.push(sql`${trafficRequests.responseStatus} >= 400`);
  if (statusFilter === 'slow') conditions.push(sql`${trafficRequests.totalDurationMs} >= 500`);

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const tunnelList = db
    .select({
      id: cloudflareTunnels.id,
      name: cloudflareTunnels.name,
      status: cloudflareTunnels.status,
    })
    .from(cloudflareTunnels)
    .orderBy(cloudflareTunnels.name)
    .all();
  const tunnelNameMap = new Map(tunnelList.map((t) => [t.id, t.name]));

  const rows = db
    .select({
      id: trafficRequests.id,
      requestId: trafficRequests.requestId,
      tunnelId: trafficRequests.tunnelId,
      method: trafficRequests.method,
      hostname: trafficRequests.hostname,
      path: trafficRequests.path,
      responseStatus: trafficRequests.responseStatus,
      totalDurationMs: trafficRequests.totalDurationMs,
      requestSizeBytes: trafficRequests.requestSizeBytes,
      responseSizeBytes: trafficRequests.responseSizeBytes,
      requestBodyCaptured: trafficRequests.requestBodyCaptured,
      responseBodyCaptured: trafficRequests.responseBodyCaptured,
      status: trafficRequests.status,
      cloudflareRayId: trafficRequests.cloudflareRayId,
      createdAt: trafficRequests.createdAt,
    })
    .from(trafficRequests)
    .where(whereClause)
    .orderBy(desc(trafficRequests.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .all()
    .map((r) => ({
      ...r,
      tunnelName: r.tunnelId ? tunnelNameMap.get(r.tunnelId) ?? null : null,
    }));

  const totalRow = db
    .select({ cnt: sql<number>`count(*)` })
    .from(trafficRequests)
    .where(whereClause)
    .get();

  const analytics = db
    .select({
      total: sql<number>`count(*)`,
      success: sql<number>`sum(case when ${trafficRequests.responseStatus} between 200 and 399 then 1 else 0 end)`,
      clientErrors: sql<number>`sum(case when ${trafficRequests.responseStatus} between 400 and 499 then 1 else 0 end)`,
      serverErrors: sql<number>`sum(case when ${trafficRequests.responseStatus} >= 500 then 1 else 0 end)`,
      bytesIn: sql<number>`coalesce(sum(${trafficRequests.requestSizeBytes}), 0)`,
      bytesOut: sql<number>`coalesce(sum(${trafficRequests.responseSizeBytes}), 0)`,
      avgDurationMs: sql<number | null>`avg(${trafficRequests.totalDurationMs})`,
    })
    .from(trafficRequests)
    .where(whereClause)
    .get();

  const replays = db.select().from(requestReplays).orderBy(desc(requestReplays.createdAt)).limit(20).all();

  return jsonOk({
    requests: rows,
    tunnels: tunnelList,
    pagination: { page, pageSize, total: Number(totalRow?.cnt ?? 0) },
    analytics: {
      total: Number(analytics?.total ?? 0),
      success: Number(analytics?.success ?? 0),
      clientErrors: Number(analytics?.clientErrors ?? 0),
      serverErrors: Number(analytics?.serverErrors ?? 0),
      bytesIn: Number(analytics?.bytesIn ?? 0),
      bytesOut: Number(analytics?.bytesOut ?? 0),
      avgDurationMs: analytics?.avgDurationMs ? Number(analytics.avgDurationMs.toFixed(1)) : null,
    },
    replays,
  });
}

const replaySchema = z.object({
  sourceTrafficRequestId: z.string().uuid().optional(),
  targetOriginUrl: z.string().url(),
  method: z.enum(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().default('/'),
  headers: z.record(z.string(), z.string()).default({}),
  body: z.string().optional(),
  confirmStateChanging: z.boolean().default(false),
});

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;

  const parsed = replaySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid replay payload.', 400);
  }

  const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(parsed.data.method);
  if (isMutating && !parsed.data.confirmStateChanging) {
    return jsonError('CONFIRMATION_REQUIRED', 'Confirm state-changing replay before executing.', 400);
  }

  let safeUrl: URL;
  try {
    const targetFull = new URL(parsed.data.path, parsed.data.targetOriginUrl).toString();
    const validated = await validateOutboundUrl(targetFull, {
      allowLoopback: true,
      allowPrivate: true,
      allowExternal: false, // Replay defaults strictly to local/private dev origins
      resolveDns: true,
    });
    safeUrl = validated.url;
  } catch (err) {
    return jsonError('SSRF_BLOCKED', (err as Error).message, 403);
  }

  const t0 = Date.now();
  const { db } = ensureDatabaseReady();
  const replayId = crypto.randomUUID();
  try {
    const res = await fetch(safeUrl.toString(), {
      method: parsed.data.method,
      headers: parsed.data.headers,
      body: isMutating ? parsed.data.body : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    const durationMs = Date.now() - t0;
    const rawResp = await res.text();
    const respCt = res.headers.get('content-type');
    const respHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      respHeaders[k] = v;
    });
    const sanitizedRespBody = redactBodyByContentType(rawResp.slice(0, 65536), respCt).body;

    db.insert(requestReplays)
      .values({
        id: replayId,
        sourceTrafficRequestId: parsed.data.sourceTrafficRequestId ?? null,
        targetOriginUrl: parsed.data.targetOriginUrl,
        method: parsed.data.method,
        path: parsed.data.path,
        sanitizedHeaders: JSON.stringify(redactHeaders(parsed.data.headers)),
        sanitizedBody: parsed.data.body
          ? redactBodyByContentType(parsed.data.body, parsed.data.headers['content-type']).body
          : null,
        responseStatus: res.status,
        sanitizedResponseHeaders: JSON.stringify(redactHeaders(respHeaders)),
        sanitizedResponseBody: sanitizedRespBody,
        durationMs,
        status: 'completed',
        executedBy: auth.session.user.id,
      })
      .run();

    return jsonOk({
      id: replayId,
      responseStatus: res.status,
      durationMs,
      headers: redactHeaders(respHeaders),
      body: sanitizedRespBody,
    });
  } catch (err) {
    db.insert(requestReplays)
      .values({
        id: replayId,
        sourceTrafficRequestId: parsed.data.sourceTrafficRequestId ?? null,
        targetOriginUrl: parsed.data.targetOriginUrl,
        method: parsed.data.method,
        path: parsed.data.path,
        sanitizedHeaders: JSON.stringify(redactHeaders(parsed.data.headers)),
        durationMs: Date.now() - t0,
        status: 'failed',
        errorMessage: (err as Error).message,
        executedBy: auth.session.user.id,
      })
      .run();
    return jsonError('REPLAY_FAILED', (err as Error).message, 502);
  }
}
