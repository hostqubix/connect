import crypto from 'node:crypto';
import { and, desc, eq, gte } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_GATEWAY_PORT, DEFAULT_HOST } from '@/config/constants';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { cloudflareRequest } from '@/server/cloudflare/client';
import { formatActionableCloudflareError } from '@/server/cloudflare/errors';
import { getConnectorLogTail, reconcileConnectorStates } from '@/server/cloudflared/manager';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  cloudflareAccounts,
  cloudflaredServices,
  cloudflareTunnels,
  gatewayRoutes,
  trafficRequests,
  tunnelConfigurations,
  tunnelConfigurationVersions,
  tunnelConnectors,
  tunnelHostnames,
  tunnelTokens,
} from '@/server/database/schema';
import { logAudit } from '@/server/logging/logger';

export const runtime = 'nodejs';

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? null;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  reconcileConnectorStates();
  const { db } = ensureDatabaseReady();

  const tunnel = db.select().from(cloudflareTunnels).where(eq(cloudflareTunnels.id, id)).get();
  if (!tunnel) return jsonError('NOT_FOUND', 'Tunnel not found.', 404);

  const account = db.select().from(cloudflareAccounts).where(eq(cloudflareAccounts.id, tunnel.accountId)).get();
  const hostnames = db.select().from(tunnelHostnames).where(eq(tunnelHostnames.tunnelId, tunnel.id)).all();
  const configuration = db.select().from(tunnelConfigurations).where(eq(tunnelConfigurations.tunnelId, tunnel.id)).get() ?? null;
  const versions = db
    .select()
    .from(tunnelConfigurationVersions)
    .where(eq(tunnelConfigurationVersions.tunnelId, tunnel.id))
    .orderBy(desc(tunnelConfigurationVersions.version))
    .limit(20)
    .all();
  const remoteConnectors = db.select().from(tunnelConnectors).where(eq(tunnelConnectors.tunnelId, tunnel.id)).all();
  const svc = db.select().from(cloudflaredServices).where(eq(cloudflaredServices.tunnelId, tunnel.id)).get() ?? null;
  const tokenRow = db.select({ id: tunnelTokens.id, keyId: tunnelTokens.keyId }).from(tunnelTokens).where(eq(tunnelTokens.tunnelId, tunnel.id)).get();
  const routes = db.select().from(gatewayRoutes).where(eq(gatewayRoutes.tunnelId, tunnel.id)).all();

  const sinceIso = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const recentTraffic = db
    .select({
      id: trafficRequests.id,
      method: trafficRequests.method,
      hostname: trafficRequests.hostname,
      path: trafficRequests.path,
      responseStatus: trafficRequests.responseStatus,
      totalDurationMs: trafficRequests.totalDurationMs,
      requestSizeBytes: trafficRequests.requestSizeBytes,
      responseSizeBytes: trafficRequests.responseSizeBytes,
      status: trafficRequests.status,
      cloudflareRayId: trafficRequests.cloudflareRayId,
      createdAt: trafficRequests.createdAt,
    })
    .from(trafficRequests)
    .where(and(eq(trafficRequests.tunnelId, tunnel.id), gte(trafficRequests.createdAt, sinceIso)))
    .orderBy(desc(trafficRequests.createdAt))
    .limit(100)
    .all();

  const durations = recentTraffic
    .map((r) => r.totalDurationMs)
    .filter((d): d is number => typeof d === 'number' && !Number.isNaN(d))
    .sort((a, b) => a - b);

  let okCount = 0;
  let errCount = 0;
  let bytesIn = 0;
  let bytesOut = 0;
  const buckets = new Map<string, { time: string; requests: number; errors: number; bytesIn: number; bytesOut: number }>();

  for (const r of recentTraffic) {
    const code = r.responseStatus ?? 0;
    if (code >= 200 && code < 400) okCount++;
    else if (code >= 400 || r.status === 'failed' || r.status === 'timeout') errCount++;
    bytesIn += r.requestSizeBytes ?? 0;
    bytesOut += r.responseSizeBytes ?? 0;

    const hourKey = r.createdAt.slice(0, 13) + ':00';
    const existing = buckets.get(hourKey) ?? { time: hourKey, requests: 0, errors: 0, bytesIn: 0, bytesOut: 0 };
    existing.requests += 1;
    if (code >= 400 || r.status === 'failed') existing.errors += 1;
    existing.bytesIn += r.requestSizeBytes ?? 0;
    existing.bytesOut += r.responseSizeBytes ?? 0;
    buckets.set(hourKey, existing);
  }

  const hasConnectedEdge = remoteConnectors.some((c) => c.status === 'connected');
  const stages = [
    { key: 'tunnel_created', label: 'Tunnel created', ok: Boolean(tunnel.remoteTunnelId) },
    { key: 'token_encrypted', label: 'Connector token encrypted', ok: Boolean(tokenRow) },
    { key: 'ingress_applied', label: 'Ingress configuration applied', ok: Boolean(configuration || hostnames.length > 0) },
    { key: 'dns_configured', label: 'DNS record created or verified', ok: hostnames.some((h) => Boolean(h.managedDnsRecordId)) },
    { key: 'connector_running', label: 'Local connector running', ok: svc?.status === 'running' },
    { key: 'edge_connected', label: 'Cloudflare edge connection active', ok: hasConnectedEdge },
    { key: 'tunnel_healthy', label: 'Remote tunnel healthy', ok: tunnel.status === 'healthy' },
  ];

  return jsonOk({
    tunnel,
    account: account ? { id: account.id, name: account.name, remoteAccountId: account.remoteAccountId } : null,
    hostnames,
    configuration,
    versions,
    remoteConnectors,
    localConnector: svc ? { ...svc, logTail: getConnectorLogTail(svc.connectorKey, 4096) } : null,
    gatewayRoutes: routes,
    stages,
    analytics: {
      totalRequests: recentTraffic.length,
      successCount: okCount,
      errorCount: errCount,
      errorRatePercent: recentTraffic.length > 0 ? Number(((errCount / recentTraffic.length) * 100).toFixed(1)) : 0,
      bytesIn,
      bytesOut,
      avgDurationMs: durations.length > 0 ? Number((durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(1)) : null,
      p50DurationMs: percentile(durations, 50),
      p95DurationMs: percentile(durations, 95),
      p99DurationMs: percentile(durations, 99),
      timeline: Array.from(buckets.values()).sort((a, b) => a.time.localeCompare(b.time)),
    },
    recentTraffic: recentTraffic.slice(0, 25),
  });
}

const toggleInspectionSchema = z.object({
  action: z.literal('toggle_inspection'),
  hostnameId: z.string().uuid(),
  enabled: z.boolean(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = requireAuth(req, { permission: 'cloudflare.tunnels.manage' });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const parsed = toggleInspectionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid inspection request.', 400);
  }

  const { db } = ensureDatabaseReady();
  const tunnel = db.select().from(cloudflareTunnels).where(eq(cloudflareTunnels.id, id)).get();
  if (!tunnel) return jsonError('NOT_FOUND', 'Tunnel not found.', 404);

  const account = db.select().from(cloudflareAccounts).where(eq(cloudflareAccounts.id, tunnel.accountId)).get();
  if (!account) return jsonError('NOT_FOUND', 'Associated Cloudflare account not found.', 404);

  const hostRow = db
    .select()
    .from(tunnelHostnames)
    .where(and(eq(tunnelHostnames.id, parsed.data.hostnameId), eq(tunnelHostnames.tunnelId, tunnel.id)))
    .get();
  if (!hostRow) return jsonError('NOT_FOUND', 'Tunnel hostname not found.', 404);

  const gwHost = process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
  const gwPort = Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT);
  const gatewayUrl = `http://${gwHost}:${gwPort}`;

  const existingCfgRow = db
    .select()
    .from(tunnelConfigurations)
    .where(eq(tunnelConfigurations.tunnelId, tunnel.id))
    .get();
  let currentIngress: Array<{ hostname?: string; path?: string; service: string; originRequest?: Record<string, unknown> }> = [];
  if (existingCfgRow?.configJson) {
    try {
      const cfgParsed = JSON.parse(existingCfgRow.configJson) as { ingress?: typeof currentIngress };
      if (Array.isArray(cfgParsed.ingress)) currentIngress = cfgParsed.ingress;
    } catch {
      currentIngress = [];
    }
  }
  if (currentIngress.length === 0) {
    const allHosts = db.select().from(tunnelHostnames).where(eq(tunnelHostnames.tunnelId, tunnel.id)).all();
    currentIngress = [
      ...allHosts.map((h) => ({
        hostname: h.hostname,
        ...(h.pathPattern ? { path: h.pathPattern } : {}),
        service: h.serviceUrl,
      })),
      { service: 'http_status:404' },
    ];
  }

  let newServiceUrl: string;
  let preservedOrigin: string | null;

  if (parsed.data.enabled) {
    const baseOrigin = hostRow.originalServiceUrl || hostRow.serviceUrl;
    if (!baseOrigin.startsWith('http://') && !baseOrigin.startsWith('https://')) {
      return jsonError(
        'UNSUPPORTED_PROTOCOL',
        `Traffic inspection is only supported for HTTP/HTTPS origins (current: ${baseOrigin}).`,
        400,
      );
    }
    // Loop prevention: refuse if origin already points at Connect Gateway
    try {
      const origParsed = new URL(baseOrigin);
      const origPort = Number(origParsed.port) || (origParsed.protocol === 'https:' ? 443 : 80);
      if (
        !hostRow.gatewayEnabled &&
        origPort === gwPort &&
        (origParsed.hostname === '127.0.0.1' || origParsed.hostname === 'localhost' || origParsed.hostname === gwHost)
      ) {
        return jsonError(
          'ROUTING_LOOP_DETECTED',
          `Origin "${baseOrigin}" already points to Connect Gateway (${gatewayUrl}). Cannot enable inspection to prevent a routing loop.`,
          400,
        );
      }
    } catch {
      return jsonError('INVALID_ORIGIN', `Invalid origin URL: ${baseOrigin}`, 400);
    }
    newServiceUrl = gatewayUrl;
    preservedOrigin = baseOrigin;
  } else {
    newServiceUrl = hostRow.originalServiceUrl || hostRow.serviceUrl;
    preservedOrigin = null;
  }

  // Update matching hostname rule while preserving all unrelated rules & catch-all
  let replaced = false;
  const updatedIngress = currentIngress.map((rule) => {
    if (
      rule.hostname &&
      rule.hostname.toLowerCase() === hostRow.hostname.toLowerCase() &&
      (rule.path ?? '') === (hostRow.pathPattern ?? '')
    ) {
      replaced = true;
      return { ...rule, service: newServiceUrl };
    }
    return rule;
  });
  if (!replaced) {
    updatedIngress.unshift({
      hostname: hostRow.hostname,
      ...(hostRow.pathPattern ? { path: hostRow.pathPattern } : {}),
      service: newServiceUrl,
    });
  }
  if (!updatedIngress.some((r) => !r.hostname)) {
    updatedIngress.push({ service: 'http_status:404' });
  }

  try {
    await cloudflareRequest({
      connectionId: account.connectionId,
      cloudflareAccountId: account.id,
      userId: auth.session.user.id,
      operation: parsed.data.enabled ? 'tunnels.enable_inspection' : 'tunnels.disable_inspection',
      resourceType: 'tunnel_config',
      resourceId: tunnel.remoteTunnelId,
      method: 'PUT',
      endpoint: `/accounts/${account.remoteAccountId}/cfd_tunnel/${tunnel.remoteTunnelId}/configurations`,
      body: { config: { ingress: updatedIngress } },
      source: 'web',
    });
  } catch (err) {
    const actionable = formatActionableCloudflareError(err, {
      operation: 'tunnels.update_config',
      accountName: account.name,
      domainName: hostRow.hostname,
    });
    return jsonError('INGRESS_UPDATE_FAILED', actionable.summary, actionable.httpStatus ?? 502, actionable);
  }

  const now = new Date().toISOString();
  const nextVersion = (existingCfgRow?.version ?? 0) + 1;
  const cfgJson = JSON.stringify({ ingress: updatedIngress });

  if (existingCfgRow) {
    db.update(tunnelConfigurations)
      .set({ version: nextVersion, configJson: cfgJson, lastSyncedAt: now, updatedAt: now })
      .where(eq(tunnelConfigurations.id, existingCfgRow.id))
      .run();
  } else {
    db.insert(tunnelConfigurations)
      .values({
        id: crypto.randomUUID(),
        tunnelId: tunnel.id,
        version: nextVersion,
        configJson: cfgJson,
        source: 'cloudflare',
        lastSyncedAt: now,
      })
      .run();
  }

  db.insert(tunnelConfigurationVersions)
    .values({
      id: crypto.randomUUID(),
      tunnelId: tunnel.id,
      version: nextVersion,
      configJson: cfgJson,
      changeSummary: parsed.data.enabled
        ? `Enabled Traffic Inspection on ${hostRow.hostname} (via ${gatewayUrl})`
        : `Disabled Traffic Inspection on ${hostRow.hostname} (restored ${newServiceUrl})`,
      source: 'local',
      createdBy: auth.session.user.id,
    })
    .run();

  db.update(tunnelHostnames)
    .set({
      gatewayEnabled: parsed.data.enabled,
      originalServiceUrl: preservedOrigin,
      serviceUrl: newServiceUrl,
      updatedAt: now,
    })
    .where(eq(tunnelHostnames.id, hostRow.id))
    .run();

  // Manage associated gateway route
  const existingRoute = db
    .select()
    .from(gatewayRoutes)
    .where(eq(gatewayRoutes.hostnameId, hostRow.id))
    .get();

  if (parsed.data.enabled && preservedOrigin) {
    const origParsed = new URL(preservedOrigin);
    if (existingRoute) {
      db.update(gatewayRoutes)
        .set({
          publicHostname: hostRow.hostname,
          pathPattern: hostRow.pathPattern || '/',
          originUrl: preservedOrigin,
          originProtocol: origParsed.protocol.replace(':', ''),
          originHost: origParsed.hostname,
          originPort: Number(origParsed.port) || (origParsed.protocol === 'https:' ? 443 : 80),
          tunnelId: tunnel.id,
          cloudflareAccountId: account.id,
          enabled: true,
          trafficLoggingEnabled: true,
          updatedAt: now,
        })
        .where(eq(gatewayRoutes.id, existingRoute.id))
        .run();
    } else {
      db.insert(gatewayRoutes)
        .values({
          id: crypto.randomUUID(),
          publicHostname: hostRow.hostname,
          pathPattern: hostRow.pathPattern || '/',
          originUrl: preservedOrigin,
          originProtocol: origParsed.protocol.replace(':', ''),
          originHost: origParsed.hostname,
          originPort: Number(origParsed.port) || (origParsed.protocol === 'https:' ? 443 : 80),
          gatewayListener: `${gwHost}:${gwPort}`,
          capturePolicyId: 'policy_default',
          trafficLoggingEnabled: true,
          websocketEnabled: true,
          preserveHostHeader: true,
          verifyOriginTls: true,
          cloudflareAccountId: account.id,
          tunnelId: tunnel.id,
          hostnameId: hostRow.id,
          enabled: true,
        })
        .run();
    }
  } else if (existingRoute) {
    db.update(gatewayRoutes)
      .set({ enabled: false, updatedAt: now })
      .where(eq(gatewayRoutes.id, existingRoute.id))
      .run();
  }

  logAudit({
    userId: auth.session.user.id,
    action: parsed.data.enabled ? 'tunnel.inspection.enabled' : 'tunnel.inspection.disabled',
    resourceType: 'tunnel_hostname',
    resourceId: hostRow.id,
    metadata: { hostname: hostRow.hostname, tunnelId: tunnel.id, serviceUrl: newServiceUrl },
    failClosed: true,
  });

  return jsonOk({
    enabled: parsed.data.enabled,
    hostname: hostRow.hostname,
    serviceUrl: newServiceUrl,
    originalServiceUrl: preservedOrigin,
  });
}
