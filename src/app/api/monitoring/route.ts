import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  healthCheckResults,
  healthIncidents,
  healthMonitors,
} from '@/server/database/schema';
import { encryptSecret } from '@/server/encryption/service';
import {
  computeMonitorStatistics,
  discoverSuggestedMonitors,
  executeHealthMonitor,
} from '@/server/monitoring/engine';

export const runtime = 'nodejs';

const createMonitorSchema = z.object({
  action: z.literal('create'),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  monitorType: z.enum(['http', 'https', 'tcp', 'dns', 'tls', 'process']).default('http'),
  targetUrl: z.string().trim().optional(),
  targetHost: z.string().trim().optional(),
  targetPort: z.coerce.number().int().min(1).max(65535).optional(),
  requestMethod: z.enum(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
  requestHeaders: z.record(z.string(), z.string()).optional(),
  expectedStatusCodes: z.array(z.number().int()).default([200, 201, 204, 301, 302]),
  intervalSeconds: z.coerce.number().int().min(10).max(86400).default(60),
  timeoutMs: z.coerce.number().int().min(500).max(60000).default(10000),
  failureThreshold: z.coerce.number().int().min(1).max(10).default(2),
  recoveryThreshold: z.coerce.number().int().min(1).max(10).default(2),
  captureResponse: z.boolean().default(true),
  verifyTls: z.boolean().default(true),
  stateChangingApproved: z.boolean().default(false),
  projectId: z.string().uuid().optional(),
  projectServiceId: z.string().uuid().optional(),
  tunnelId: z.string().uuid().optional(),
  hostnameId: z.string().uuid().optional(),
});

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const url = new URL(req.url);
  const monitorId = url.searchParams.get('id');

  if (monitorId) {
    const monitor = db.select().from(healthMonitors).where(eq(healthMonitors.id, monitorId)).get();
    if (!monitor) return jsonError('NOT_FOUND', 'Monitor not found.', 404);
    const results = db
      .select()
      .from(healthCheckResults)
      .where(eq(healthCheckResults.monitorId, monitorId))
      .orderBy(desc(healthCheckResults.createdAt))
      .limit(50)
      .all();
    const incidents = db
      .select()
      .from(healthIncidents)
      .where(eq(healthIncidents.monitorId, monitorId))
      .orderBy(desc(healthIncidents.startedAt))
      .all();
    const stats24h = computeMonitorStatistics(monitorId, 24);
    const stats7d = computeMonitorStatistics(monitorId, 24 * 7);
    return jsonOk({ monitor, results, incidents, stats24h, stats7d });
  }

  const monitors = db.select().from(healthMonitors).orderBy(desc(healthMonitors.createdAt)).all();
  const incidents = db.select().from(healthIncidents).orderBy(desc(healthIncidents.startedAt)).limit(50).all();
  const suggestions = discoverSuggestedMonitors();

  return jsonOk({
    monitors: monitors.map((m) => ({
      ...m,
      encryptedRequestHeaders: undefined,
      encryptedRequestBody: undefined,
      stats24h: computeMonitorStatistics(m.id, 24),
    })),
    incidents,
    suggestions,
  });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'monitoring.manage' });
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => null);
  const action = (raw as { action?: string } | null)?.action;

  if (action === 'create') {
    const parsed = createMonitorSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid monitor.', 400);
    }
    const isStateChanging = !['GET', 'HEAD', 'OPTIONS'].includes(parsed.data.requestMethod);
    if (isStateChanging && !parsed.data.stateChangingApproved) {
      return jsonError(
        'APPROVAL_REQUIRED',
        'State-changing HTTP methods require explicit confirmation.',
        400,
      );
    }

    const { db } = ensureDatabaseReady();
    const id = crypto.randomUUID();
    db.insert(healthMonitors)
      .values({
        id,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        monitorType: parsed.data.monitorType,
        targetUrl: parsed.data.targetUrl ?? null,
        targetHost: parsed.data.targetHost ?? null,
        targetPort: parsed.data.targetPort ?? null,
        requestMethod: parsed.data.requestMethod,
        encryptedRequestHeaders: parsed.data.requestHeaders
          ? encryptSecret(JSON.stringify(parsed.data.requestHeaders), {
              aad: `health_monitors:${id}:headers`,
            })
          : null,
        expectedStatusCodes: JSON.stringify(parsed.data.expectedStatusCodes),
        intervalSeconds: parsed.data.intervalSeconds,
        timeoutMs: parsed.data.timeoutMs,
        failureThreshold: parsed.data.failureThreshold,
        recoveryThreshold: parsed.data.recoveryThreshold,
        captureResponse: parsed.data.captureResponse,
        verifyTls: parsed.data.verifyTls,
        stateChangingApproved: parsed.data.stateChangingApproved,
        projectId: parsed.data.projectId ?? null,
        projectServiceId: parsed.data.projectServiceId ?? null,
        tunnelId: parsed.data.tunnelId ?? null,
        hostnameId: parsed.data.hostnameId ?? null,
        nextCheckAt: new Date().toISOString(),
      })
      .run();
    return jsonOk({ id }, {}, 201);
  }

  if (action === 'run_now') {
    const parsed = z.object({ monitorId: z.string().uuid() }).safeParse(raw);
    if (!parsed.success) return jsonError('VALIDATION_ERROR', 'monitorId required.', 400);
    const res = await executeHealthMonitor(parsed.data.monitorId);
    return jsonOk(res);
  }

  if (action === 'toggle') {
    const parsed = z.object({ monitorId: z.string().uuid(), enabled: z.boolean() }).safeParse(raw);
    if (!parsed.success) return jsonError('VALIDATION_ERROR', 'monitorId and enabled required.', 400);
    const { db } = ensureDatabaseReady();
    db.update(healthMonitors)
      .set({
        enabled: parsed.data.enabled,
        currentStatus: parsed.data.enabled ? 'unknown' : 'paused',
        updatedAt: new Date().toISOString(),
      })
      .where(eq(healthMonitors.id, parsed.data.monitorId))
      .run();
    return jsonOk({ updated: true });
  }

  if (action === 'acknowledge_incident') {
    const parsed = z
      .object({ incidentId: z.string().uuid(), notes: z.string().max(1000).optional() })
      .safeParse(raw);
    if (!parsed.success) return jsonError('VALIDATION_ERROR', 'incidentId required.', 400);
    const { db } = ensureDatabaseReady();
    db.update(healthIncidents)
      .set({
        status: 'acknowledged',
        acknowledgedAt: new Date().toISOString(),
        acknowledgedBy: auth.session.user.email,
        notes: parsed.data.notes ?? null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(healthIncidents.id, parsed.data.incidentId))
      .run();
    return jsonOk({ acknowledged: true });
  }

  return jsonError('INVALID_ACTION', 'Unsupported monitoring action.', 400);
}

export async function DELETE(req: Request) {
  const auth = requireAuth(req, { permission: 'monitoring.manage' });
  if (!auth.ok) return auth.response;

  const parsed = z.object({ monitorId: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Valid monitorId required.', 400);

  const { db } = ensureDatabaseReady();
  db.delete(healthMonitors).where(eq(healthMonitors.id, parsed.data.monitorId)).run();
  return jsonOk({ deleted: true });
}
