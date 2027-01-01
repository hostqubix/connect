import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  networkDiagnostics,
  requestCollections,
  savedApiRequests,
  webhookEndpoints,
  webhookEvents,
  webhookForwardingRules,
} from '@/server/database/schema';
import { runDiagnosticSuite } from '@/server/diagnostics/runner';
import { encryptSecret } from '@/server/encryption/service';
import { redactHeaders } from '@/server/security/redaction';
import { safeHttpUrlSchema, validateOutboundUrl } from '@/server/security/validation';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const section = new URL(req.url).searchParams.get('section') || 'all';

  if (section === 'diagnostics') {
    const results = db
      .select()
      .from(networkDiagnostics)
      .orderBy(desc(networkDiagnostics.createdAt))
      .limit(40)
      .all();
    return jsonOk({ diagnostics: results });
  }

  return jsonOk({
    collections: db.select().from(requestCollections).orderBy(desc(requestCollections.createdAt)).all(),
    savedRequests: db.select().from(savedApiRequests).orderBy(desc(savedApiRequests.updatedAt)).all(),
    webhooks: db.select().from(webhookEndpoints).orderBy(desc(webhookEndpoints.createdAt)).all(),
    webhookEvents: db.select().from(webhookEvents).orderBy(desc(webhookEvents.receivedAt)).limit(50).all(),
    webhookForwardingRules: db.select().from(webhookForwardingRules).all(),
    diagnostics: db.select().from(networkDiagnostics).orderBy(desc(networkDiagnostics.createdAt)).limit(30).all(),
  });
}

export async function POST(req: Request) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => null);
  const action = (raw as { action?: string } | null)?.action;
  const { db } = ensureDatabaseReady();

  if (action === 'run_diagnostics') {
    const p = z
      .object({
        targetHost: z.string().trim().optional(),
        targetPort: z.coerce.number().int().min(1).max(65535).optional(),
      })
      .safeParse(raw);
    const results = await runDiagnosticSuite({
      runBy: auth.session.user.id,
      targetHost: p.success ? p.data.targetHost : undefined,
      targetPort: p.success ? p.data.targetPort : undefined,
    });
    return jsonOk({ results });
  }

  if (action === 'send_api_request') {
    const p = z
      .object({
        method: z.enum(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']),
        url: safeHttpUrlSchema,
        headers: z.record(z.string(), z.string()).default({}),
        body: z.string().optional(),
        allowExternal: z.boolean().default(false),
      })
      .safeParse(raw);
    if (!p.success) return jsonError('VALIDATION_ERROR', p.error.issues[0]?.message || 'Invalid request.', 400);

    try {
      await validateOutboundUrl(p.data.url, {
        allowLoopback: true,
        allowPrivate: true,
        allowExternal: p.data.allowExternal,
        resolveDns: true,
      });
    } catch (err) {
      return jsonError('DESTINATION_BLOCKED', (err as Error).message, 403);
    }

    const t0 = Date.now();
    try {
      const res = await fetch(p.data.url, {
        method: p.data.method,
        headers: p.data.headers,
        body: ['GET', 'HEAD'].includes(p.data.method) ? undefined : p.data.body,
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
      });
      const durationMs = Date.now() - t0;
      const rawText = await res.text();
      const respHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        respHeaders[k] = v;
      });
      return jsonOk({
        status: res.status,
        statusText: res.statusText,
        durationMs,
        sizeBytes: Buffer.byteLength(rawText, 'utf8'),
        headers: redactHeaders(respHeaders),
        body: rawText.slice(0, 128 * 1024),
        truncated: rawText.length > 128 * 1024,
      });
    } catch (err) {
      return jsonError('REQUEST_FAILED', (err as Error).message, 502);
    }
  }

  if (action === 'create_collection') {
    const p = z
      .object({ name: z.string().trim().min(1).max(80), description: z.string().max(300).optional() })
      .safeParse(raw);
    if (!p.success) return jsonError('VALIDATION_ERROR', 'Collection name required.', 400);
    const id = crypto.randomUUID();
    db.insert(requestCollections)
      .values({ id, name: p.data.name, description: p.data.description ?? null, createdBy: auth.session.user.id })
      .run();
    return jsonOk({ id }, {}, 201);
  }

  if (action === 'save_request') {
    const p = z
      .object({
        name: z.string().trim().min(1).max(100),
        collectionId: z.string().uuid().optional(),
        method: z.string().default('GET'),
        url: safeHttpUrlSchema,
        headersJson: z.string().default('[]'),
        bodyType: z.string().default('none'),
        bodyContent: z.string().optional(),
      })
      .safeParse(raw);
    if (!p.success) return jsonError('VALIDATION_ERROR', 'Valid request name and URL required.', 400);
    const id = crypto.randomUUID();
    db.insert(savedApiRequests)
      .values({
        id,
        collectionId: p.data.collectionId ?? null,
        name: p.data.name,
        method: p.data.method,
        url: p.data.url,
        headersJson: p.data.headersJson,
        bodyType: p.data.bodyType,
        bodyContent: p.data.bodyContent ?? null,
      })
      .run();
    return jsonOk({ id }, {}, 201);
  }

  if (action === 'create_webhook') {
    const p = z
      .object({
        name: z.string().trim().min(1).max(100),
        responseStatus: z.coerce.number().int().min(100).max(599).default(200),
        responseBody: z.string().default('{"ok":true}'),
        signatureProvider: z.enum(['none', 'hmac-sha256', 'stripe', 'github']).default('none'),
        signatureHeader: z.string().optional(),
        signingSecret: z.string().optional(),
        forwardTargetUrl: safeHttpUrlSchema.optional(),
      })
      .safeParse(raw);
    if (!p.success) return jsonError('VALIDATION_ERROR', 'Invalid webhook configuration.', 400);

    const id = crypto.randomUUID();
    const slug = `wh_${crypto.randomBytes(6).toString('hex')}`;
    db.insert(webhookEndpoints)
      .values({
        id,
        slug,
        name: p.data.name,
        responseStatus: p.data.responseStatus,
        responseBody: p.data.responseBody,
        signatureProvider: p.data.signatureProvider,
        signatureHeader: p.data.signatureHeader ?? null,
        encryptedSigningSecret: p.data.signingSecret
          ? encryptSecret(p.data.signingSecret, { aad: `webhook_endpoints:${id}` })
          : null,
        enabled: true,
      })
      .run();

    if (p.data.forwardTargetUrl) {
      db.insert(webhookForwardingRules)
        .values({
          id: crypto.randomUUID(),
          endpointId: id,
          targetUrl: p.data.forwardTargetUrl,
          enabled: true,
        })
        .run();
    }

    return jsonOk({ id, slug, path: `/__hqx_webhook/${slug}` }, {}, 201);
  }

  return jsonError('INVALID_ACTION', 'Unsupported devtools action.', 400);
}

export async function DELETE(req: Request) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const p = z
    .object({ webhookId: z.string().uuid().optional(), savedRequestId: z.string().uuid().optional() })
    .safeParse(await req.json().catch(() => null));
  if (!p.success) return jsonError('VALIDATION_ERROR', 'Invalid delete payload.', 400);

  const { db } = ensureDatabaseReady();
  if (p.data.webhookId) db.delete(webhookEndpoints).where(eq(webhookEndpoints.id, p.data.webhookId)).run();
  if (p.data.savedRequestId) db.delete(savedApiRequests).where(eq(savedApiRequests.id, p.data.savedRequestId)).run();
  return jsonOk({ deleted: true });
}
