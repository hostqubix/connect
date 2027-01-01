import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { probeConnectionCapabilities } from '@/server/cloudflare/capabilities';
import { cloudflareRequest } from '@/server/cloudflare/client';
import { formatActionableCloudflareError } from '@/server/cloudflare/errors';
import { removeManagedConnectorTokenFile, stopManagedConnector } from '@/server/cloudflared/manager';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  cloudflareAccounts,
  cloudflareConnections,
  cloudflaredServices,
  cloudflareTunnels,
  cloudflareZones,
} from '@/server/database/schema';
import { encryptSecret } from '@/server/encryption/service';
import { logAudit } from '@/server/logging/logger';
import { synchronizeCloudflareConnection } from '@/server/synchronization/engine';

export const runtime = 'nodejs';

const apiTokenSchema = z.object({
  label: z.string().trim().min(2, 'Connection name must be at least 2 characters.').max(100),
  apiToken: z
    .string()
    .transform((v) => v.trim())
    .pipe(
      z
        .string()
        .min(16, 'API token appears too short. Paste the full token from Cloudflare.')
        .max(512, 'API token is too long.')
        .refine((v) => !/\s/.test(v), 'API token must not contain spaces or newlines.'),
    ),
});

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const rows = db
    .select({
      id: cloudflareConnections.id,
      label: cloudflareConnections.label,
      detectedCapabilitiesJson: cloudflareConnections.detectedCapabilitiesJson,
      status: cloudflareConnections.status,
      lastValidatedAt: cloudflareConnections.lastValidatedAt,
      lastSyncAt: cloudflareConnections.lastSyncAt,
      lastError: cloudflareConnections.lastError,
      tokenExpiresAt: cloudflareConnections.tokenExpiresAt,
      createdAt: cloudflareConnections.createdAt,
    })
    .from(cloudflareConnections)
    .orderBy(desc(cloudflareConnections.createdAt))
    .all();

  const accounts = db.select().from(cloudflareAccounts).all();
  const zones = db.select({ connectionId: cloudflareZones.connectionId }).from(cloudflareZones).all();
  const tunnels = db.select({ connectionId: cloudflareTunnels.connectionId }).from(cloudflareTunnels).all();

  return jsonOk({
    connections: rows.map((r) => {
      const matchedAccounts = accounts.filter((a) => a.connectionId === r.id);
      return {
        ...r,
        detectedCapabilities: JSON.parse(r.detectedCapabilitiesJson || '{}'),
        accountNames: matchedAccounts.map((a) => a.name),
        accountsCount: matchedAccounts.length,
        domainsCount: zones.filter((z) => z.connectionId === r.id).length,
        tunnelsCount: tunnels.filter((t) => t.connectionId === r.id).length,
      };
    }),
  });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'cloudflare.accounts.manage' });
  if (!auth.ok) return auth.response;

  const parsed = apiTokenSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid token payload.', 400);
  }

  // Validate token live via official Cloudflare token verification endpoint before storing
  try {
    const verifyRes = await cloudflareRequest<{ id?: string; status?: string; expires_on?: string }>({
      bearerTokenOverride: parsed.data.apiToken,
      userId: auth.session.user.id,
      operation: 'user.tokens.verify',
      resourceType: 'api_token',
      endpoint: '/user/tokens/verify',
      maxRetries: 0,
      source: 'web',
    });

    if (verifyRes.result?.status && verifyRes.result.status !== 'active') {
      return jsonError(
        'TOKEN_INACTIVE',
        `This Cloudflare API token is "${verifyRes.result.status}". Generate an active token in Cloudflare.`,
        400,
      );
    }

    const tokenExpiresAt = verifyRes.result?.expires_on ?? null;
    const { db } = ensureDatabaseReady();
    const connectionId = crypto.randomUUID();
    const encryptedToken = encryptSecret(parsed.data.apiToken, {
      aad: `cloudflare_connections:${connectionId}:api_token`,
    });

    db.insert(cloudflareConnections)
      .values({
        id: connectionId,
        label: parsed.data.label,
        authMethod: 'api_token',
        encryptedApiToken: encryptedToken,
        tokenExpiresAt,
        status: 'active',
        lastValidatedAt: new Date().toISOString(),
        createdBy: auth.session.user.id,
      })
      .run();

    logAudit({
      userId: auth.session.user.id,
      action: 'cloudflare.connection.created',
      resourceType: 'cloudflare_connection',
      resourceId: connectionId,
      metadata: { label: parsed.data.label },
      failClosed: true,
    });

    // Probe real token capabilities (non-destructive)
    const capabilities = await probeConnectionCapabilities(connectionId).catch(() => null);

    // Automatically discover accounts, domains, DNS records, tunnels, configs, and connectors
    let syncSummary = null;
    try {
      syncSummary = await synchronizeCloudflareConnection({
        connectionId,
        scope: 'full',
        trigger: 'initial',
        source: 'web',
        userId: auth.session.user.id,
      });
    } catch (err) {
      syncSummary = { status: 'partial', errors: [(err as Error).message] };
    }

    return jsonOk(
      { connectionId, label: parsed.data.label, capabilities, sync: syncSummary },
      {},
      201,
    );
  } catch (err) {
    const actionable = formatActionableCloudflareError(err, { operation: 'user.tokens.verify' });
    return jsonError('TOKEN_INVALID', actionable.summary, 400, actionable);
  }
}

const patchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('rename'),
    connectionId: z.string().uuid(),
    label: z.string().trim().min(2, 'Connection name must be at least 2 characters.').max(100),
  }),
  z.object({
    action: z.literal('test'),
    connectionId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('replace_token'),
    connectionId: z.string().uuid(),
    apiToken: z
      .string()
      .transform((v) => v.trim())
      .pipe(
        z
          .string()
          .min(16, 'API token appears too short.')
          .max(512)
          .refine((v) => !/\s/.test(v), 'API token must not contain spaces or newlines.'),
      ),
  }),
]);

export async function PATCH(req: Request) {
  const auth = requireAuth(req, { permission: 'cloudflare.accounts.manage' });
  if (!auth.ok) return auth.response;

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid update request.', 400);
  }

  const { db } = ensureDatabaseReady();
  const conn = db
    .select()
    .from(cloudflareConnections)
    .where(eq(cloudflareConnections.id, parsed.data.connectionId))
    .get();
  if (!conn) return jsonError('NOT_FOUND', 'Cloudflare connection not found.', 404);

  if (parsed.data.action === 'rename') {
    db.update(cloudflareConnections)
      .set({ label: parsed.data.label, updatedAt: new Date().toISOString() })
      .where(eq(cloudflareConnections.id, conn.id))
      .run();
    logAudit({
      userId: auth.session.user.id,
      action: 'cloudflare.connection.renamed',
      resourceType: 'cloudflare_connection',
      resourceId: conn.id,
      metadata: { label: parsed.data.label },
    });
    return jsonOk({ updated: true, label: parsed.data.label });
  }

  if (parsed.data.action === 'test') {
    try {
      await cloudflareRequest({
        connectionId: conn.id,
        userId: auth.session.user.id,
        operation: 'user.tokens.verify',
        resourceType: 'api_token',
        endpoint: '/user/tokens/verify',
        maxRetries: 0,
        source: 'web',
      });
      const capabilities = await probeConnectionCapabilities(conn.id);
      return jsonOk({ ok: true, capabilities });
    } catch (err) {
      const actionable = formatActionableCloudflareError(err, { operation: 'user.tokens.verify' });
      db.update(cloudflareConnections)
        .set({ status: 'error', lastError: actionable.providerMessage, updatedAt: new Date().toISOString() })
        .where(eq(cloudflareConnections.id, conn.id))
        .run();
      return jsonError('CONNECTION_TEST_FAILED', actionable.summary, 400, actionable);
    }
  }

  // replace_token: validate new token BEFORE overwriting existing encrypted credential
  try {
    const verifyRes = await cloudflareRequest<{ status?: string; expires_on?: string }>({
      bearerTokenOverride: parsed.data.apiToken,
      userId: auth.session.user.id,
      operation: 'user.tokens.verify_replacement',
      resourceType: 'api_token',
      endpoint: '/user/tokens/verify',
      maxRetries: 0,
      source: 'web',
    });

    if (verifyRes.result?.status && verifyRes.result.status !== 'active') {
      return jsonError(
        'TOKEN_INACTIVE',
        `Replacement token is "${verifyRes.result.status}". Existing connection was preserved.`,
        400,
      );
    }

    const encrypted = encryptSecret(parsed.data.apiToken, {
      aad: `cloudflare_connections:${conn.id}:api_token`,
    });

    db.update(cloudflareConnections)
      .set({
        encryptedApiToken: encrypted,
        tokenExpiresAt: verifyRes.result?.expires_on ?? null,
        status: 'active',
        lastError: null,
        lastValidatedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(cloudflareConnections.id, conn.id))
      .run();

    logAudit({
      userId: auth.session.user.id,
      action: 'cloudflare.connection.token_replaced',
      resourceType: 'cloudflare_connection',
      resourceId: conn.id,
      failClosed: true,
    });

    const capabilities = await probeConnectionCapabilities(conn.id).catch(() => null);
    const sync = await synchronizeCloudflareConnection({
      connectionId: conn.id,
      scope: 'full',
      trigger: 'manual',
      source: 'web',
      userId: auth.session.user.id,
    }).catch(() => null);

    return jsonOk({ replaced: true, capabilities, sync });
  } catch (err) {
    const actionable = formatActionableCloudflareError(err, {
      operation: 'user.tokens.verify_replacement',
    });
    return jsonError(
      'TOKEN_REPLACEMENT_FAILED',
      `${actionable.summary} Existing connection was preserved.`,
      400,
      actionable,
    );
  }
}

export async function DELETE(req: Request) {
  const auth = requireAuth(req, { permission: 'cloudflare.accounts.manage' });
  if (!auth.ok) return auth.response;

  const parsed = z.object({ connectionId: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Valid connectionId required.', 400);
  }

  const { db } = ensureDatabaseReady();
  // Stop any local managed cloudflared connectors tied to this connection before removing it
  const connTunnels = db
    .select({ id: cloudflareTunnels.id })
    .from(cloudflareTunnels)
    .where(eq(cloudflareTunnels.connectionId, parsed.data.connectionId))
    .all();
  for (const t of connTunnels) {
    const svcs = db
      .select()
      .from(cloudflaredServices)
      .where(eq(cloudflaredServices.tunnelId, t.id))
      .all();
    for (const s of svcs) {
      try {
        stopManagedConnector(s.id);
      } catch {
        // continue disconnecting even if process already exited
      }
      removeManagedConnectorTokenFile(s.connectorKey);
    }
  }

  db.delete(cloudflareConnections).where(eq(cloudflareConnections.id, parsed.data.connectionId)).run();
  logAudit({
    userId: auth.session.user.id,
    action: 'cloudflare.connection.disconnected',
    resourceType: 'cloudflare_connection',
    resourceId: parsed.data.connectionId,
    failClosed: true,
  });
  return jsonOk({ deleted: true });
}
