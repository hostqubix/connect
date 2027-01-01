import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { CloudflareApiError, cloudflareRequest } from '@/server/cloudflare/client';
import { formatActionableCloudflareError } from '@/server/cloudflare/errors';
import {
  getConnectorLogTail,
  reconcileConnectorStates,
  removeManagedConnectorTokenFile,
  startManagedConnector,
  stopManagedConnector,
} from '@/server/cloudflared/manager';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  cloudflareAccounts,
  cloudflaredServices,
  cloudflareTunnels,
  cloudflareZones,
  dnsRecords,
  tunnelConfigurations,
  tunnelConfigurationVersions,
  tunnelHostnames,
  tunnelTokens,
} from '@/server/database/schema';
import { encryptSecret } from '@/server/encryption/service';
import { loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import { logAudit } from '@/server/logging/logger';
import { hostnameSchema, safeOriginUrlSchema } from '@/server/security/validation';
import { synchronizeCloudflareConnection } from '@/server/synchronization/engine';

export const runtime = 'nodejs';

const createTunnelSchema = z.object({
  accountId: z.string().uuid(),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional(),
  hostname: hostnameSchema.optional(),
  zoneId: z.string().uuid().optional(),
  serviceUrl: safeOriginUrlSchema.optional(),
  pathPattern: z.string().trim().optional(),
  createDnsRecord: z.boolean().default(true),
  createDnsOnIngressFailure: z.boolean().default(false),
  registerLocalConnector: z.boolean().default(true),
  autoStartConnector: z.boolean().default(true),
});

const retryDnsSchema = z.object({
  action: z.literal('retry_dns'),
  tunnelId: z.string().uuid(),
  hostname: hostnameSchema,
  zoneId: z.string().uuid(),
});

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  reconcileConnectorStates();
  const { db } = ensureDatabaseReady();
  const tunnels = db.select().from(cloudflareTunnels).all();
  const hostnames = db.select().from(tunnelHostnames).all();
  const configs = db.select().from(tunnelConfigurations).all();
  const versions = db.select().from(tunnelConfigurationVersions).all();
  const services = db.select().from(cloudflaredServices).all();

  return jsonOk({
    tunnels: tunnels.map((t) => {
      const svc = services.find((s) => s.tunnelId === t.id) ?? null;
      return {
        ...t,
        hostnames: hostnames.filter((h) => h.tunnelId === t.id),
        configuration: configs.find((c) => c.tunnelId === t.id) ?? null,
        versionCount: versions.filter((v) => v.tunnelId === t.id).length,
        localConnector: svc
          ? {
              ...svc,
              logTail: getConnectorLogTail(svc.connectorKey, 2048),
            }
          : null,
      };
    }),
  });
}

async function createOrVerifyTunnelDns(params: {
  account: typeof cloudflareAccounts.$inferSelect;
  zone: typeof cloudflareZones.$inferSelect;
  localTunnelId: string;
  remoteTunnelId: string;
  hostname: string;
  userId: string;
  correlationId: string;
}): Promise<{ dnsRecordId: string; reusedExisting: boolean }> {
  // Guard: verify zone belongs to the selected account when known
  if (params.zone.accountId && params.zone.accountId !== params.account.id) {
    throw new Error(
      `Zone "${params.zone.name}" belongs to a different Cloudflare account than "${params.account.name}". Select a domain under the same account.`,
    );
  }

  const { db } = ensureDatabaseReady();
  const targetContent = `${params.remoteTunnelId}.cfargotunnel.com`;

  // Check if matching record already exists remotely to prevent duplicates
  const existingList = await cloudflareRequest<
    Array<{ id: string; type: string; name: string; content: string; ttl: number; proxied?: boolean }>
  >({
    connectionId: params.account.connectionId,
    cloudflareAccountId: params.account.id,
    cloudflareZoneId: params.zone.id,
    userId: params.userId,
    correlationId: params.correlationId,
    operation: 'dns_records.lookup_existing',
    resourceType: 'dns_record',
    endpoint: `/zones/${params.zone.remoteZoneId}/dns_records`,
    query: { name: params.hostname },
    maxRetries: 0,
    source: 'web',
  });

  const matchingCname = existingList.result?.find(
    (r) => r.type === 'CNAME' && r.name.toLowerCase() === params.hostname.toLowerCase() && r.content === targetContent,
  );
  if (matchingCname) {
    return { dnsRecordId: matchingCname.id, reusedExisting: true };
  }

  const conflict = existingList.result?.find(
    (r) => r.name.toLowerCase() === params.hostname.toLowerCase() && r.content !== targetContent,
  );
  if (conflict) {
    throw new Error(
      `A conflicting ${conflict.type} record already exists for "${params.hostname}" pointing to "${conflict.content}". Update or remove it before binding this tunnel.`,
    );
  }

  const dnsRes = await cloudflareRequest<{ id: string; name: string; content: string }>({
    connectionId: params.account.connectionId,
    cloudflareAccountId: params.account.id,
    cloudflareZoneId: params.zone.id,
    userId: params.userId,
    correlationId: params.correlationId,
    operation: 'dns_records.create',
    resourceType: 'dns_record',
    method: 'POST',
    endpoint: `/zones/${params.zone.remoteZoneId}/dns_records`,
    body: {
      type: 'CNAME',
      name: params.hostname,
      content: targetContent,
      proxied: true,
      comment: 'Managed by Connect',
    },
    source: 'web',
  });

  db.insert(dnsRecords)
    .values({
      id: crypto.randomUUID(),
      zoneId: params.zone.id,
      remoteRecordId: dnsRes.result.id,
      type: 'CNAME',
      name: params.hostname,
      content: targetContent,
      ttl: 1,
      proxied: true,
      comment: 'Managed by Connect',
      managedByHostqubix: true,
      associatedTunnelId: params.localTunnelId,
      syncStatus: 'synced',
      lastSyncedAt: new Date().toISOString(),
    })
    .onConflictDoNothing()
    .run();

  return { dnsRecordId: dnsRes.result.id, reusedExisting: false };
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'cloudflare.tunnels.manage' });
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => null);
  const { db } = ensureDatabaseReady();

  // Safe resume: attach/create DNS record for an already-created tunnel without duplicating it
  if ((raw as { action?: string } | null)?.action === 'retry_dns') {
    const parsedRetry = retryDnsSchema.safeParse(raw);
    if (!parsedRetry.success) {
      return jsonError('VALIDATION_ERROR', parsedRetry.error.issues[0]?.message || 'Invalid retry DNS payload.', 400);
    }

    const tunnel = db
      .select()
      .from(cloudflareTunnels)
      .where(eq(cloudflareTunnels.id, parsedRetry.data.tunnelId))
      .get();
    if (!tunnel) return jsonError('NOT_FOUND', 'Tunnel not found.', 404);

    const account = db
      .select()
      .from(cloudflareAccounts)
      .where(eq(cloudflareAccounts.id, tunnel.accountId))
      .get();
    const zone = db
      .select()
      .from(cloudflareZones)
      .where(eq(cloudflareZones.id, parsedRetry.data.zoneId))
      .get();
    if (!account || !zone) {
      return jsonError('NOT_FOUND', 'Associated Cloudflare account or zone not found.', 404);
    }

    try {
      const dnsOutcome = await createOrVerifyTunnelDns({
        account,
        zone,
        localTunnelId: tunnel.id,
        remoteTunnelId: tunnel.remoteTunnelId,
        hostname: parsedRetry.data.hostname,
        userId: auth.session.user.id,
        correlationId: crypto.randomUUID(),
      });
      const existingHost = db
        .select()
        .from(tunnelHostnames)
        .where(eq(tunnelHostnames.tunnelId, tunnel.id))
        .all()
        .find((h) => h.hostname.toLowerCase() === parsedRetry.data.hostname.toLowerCase());
      if (existingHost) {
        db.update(tunnelHostnames)
          .set({ managedDnsRecordId: dnsOutcome.dnsRecordId, zoneId: zone.id, updatedAt: new Date().toISOString() })
          .where(eq(tunnelHostnames.id, existingHost.id))
          .run();
      }
      return jsonOk(dnsOutcome);
    } catch (err) {
      const actionable = formatActionableCloudflareError(err, {
        operation: 'dns_records.create',
        accountName: account.name,
        domainName: zone.name,
      });
      return jsonError('DNS_CREATE_FAILED', actionable.summary, actionable.httpStatus === 401 ? 401 : 403, actionable);
    }
  }

  const parsed = createTunnelSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid tunnel input.', 400);
  }

  const account = db
    .select()
    .from(cloudflareAccounts)
    .where(eq(cloudflareAccounts.id, parsed.data.accountId))
    .get();
  if (!account) {
    return jsonError('ACCOUNT_NOT_FOUND', 'Selected Cloudflare account was not found.', 404);
  }

  const zone = parsed.data.zoneId
    ? db.select().from(cloudflareZones).where(eq(cloudflareZones.id, parsed.data.zoneId)).get()
    : undefined;

  // Validate zone ↔ account ownership before creating any remote resources
  if (zone && zone.accountId && zone.accountId !== account.id) {
    return jsonError(
      'ACCOUNT_ZONE_MISMATCH',
      `Domain "${zone.name}" does not belong to Cloudflare account "${account.name}". Select a domain belonging to the same account.`,
      400,
    );
  }

  const correlationId = crypto.randomUUID();
  const tunnelSecret = crypto.randomBytes(32).toString('base64');

  // Step 1: Create remote tunnel
  let remote: { id: string; name: string; status?: string; token?: string; created_at?: string };
  try {
    const createRes = await cloudflareRequest<typeof remote>({
      connectionId: account.connectionId,
      cloudflareAccountId: account.id,
      userId: auth.session.user.id,
      correlationId,
      operation: 'tunnels.create',
      resourceType: 'tunnel',
      method: 'POST',
      endpoint: `/accounts/${account.remoteAccountId}/cfd_tunnel`,
      body: {
        name: parsed.data.name,
        tunnel_secret: tunnelSecret,
        config_src: 'cloudflare',
      },
      source: 'web',
    });
    remote = createRes.result;
  } catch (err) {
    const actionable = formatActionableCloudflareError(err, {
      operation: 'tunnels.create',
      accountName: account.name,
      domainName: zone?.name,
    });
    return jsonError('TUNNEL_CREATE_FAILED', actionable.summary, actionable.httpStatus ?? 502, actionable);
  }

  const localTunnelId = crypto.randomUUID();
  db.insert(cloudflareTunnels)
    .values({
      id: localTunnelId,
      connectionId: account.connectionId,
      accountId: account.id,
      remoteTunnelId: remote.id,
      name: remote.name,
      description: parsed.data.description ?? null,
      status: remote.status ?? 'inactive',
      configSrc: 'cloudflare',
      remoteCreatedAt: remote.created_at ?? new Date().toISOString(),
      syncStatus: 'synced',
      lastSyncedAt: new Date().toISOString(),
    })
    .run();

  let localConnectorId: string | null = null;
  if (parsed.data.registerLocalConnector) {
    localConnectorId = crypto.randomUUID();
    db.insert(cloudflaredServices)
      .values({
        id: localConnectorId,
        connectorKey: `connect-${localTunnelId.slice(0, 8)}`,
        tunnelId: localTunnelId,
        serviceManager: 'child_process',
        status: 'stopped',
      })
      .onConflictDoNothing()
      .run();
  }

  // Step 2: Store encrypted connector token (distinct from REST API token!)
  const warnings: string[] = [];
  let tokenStored = false;
  if (remote.token) {
    const km = loadOrInitializeMasterKey();
    db.insert(tunnelTokens)
      .values({
        id: crypto.randomUUID(),
        tunnelId: localTunnelId,
        encryptedToken: encryptSecret(remote.token, { aad: `tunnel_tokens:${localTunnelId}` }),
        keyId: km.keyId,
      })
      .run();
    tokenStored = true;
  } else {
    try {
      const tokenRes = await cloudflareRequest<string>({
        connectionId: account.connectionId,
        cloudflareAccountId: account.id,
        userId: auth.session.user.id,
        correlationId,
        operation: 'tunnels.get_token',
        resourceType: 'tunnel_token',
        resourceId: remote.id,
        endpoint: `/accounts/${account.remoteAccountId}/cfd_tunnel/${remote.id}/token`,
        source: 'web',
      });
      if (typeof tokenRes.result === 'string' && tokenRes.result.length > 0) {
        const km = loadOrInitializeMasterKey();
        db.insert(tunnelTokens)
          .values({
            id: crypto.randomUUID(),
            tunnelId: localTunnelId,
            encryptedToken: encryptSecret(tokenRes.result, {
              aad: `tunnel_tokens:${localTunnelId}`,
            }),
            keyId: km.keyId,
          })
          .run();
        tokenStored = true;
      }
    } catch (err) {
      warnings.push(
        formatActionableCloudflareError(err, {
          operation: 'tunnels.get_token',
          accountName: account.name,
        }).summary,
      );
    }
  }

  // Step 3: Optional ingress configuration & DNS CNAME (partial failure safe — never hides created tunnel!)
  let dnsError: ReturnType<typeof formatActionableCloudflareError> | null = null;
  let managedDnsId: string | null = null;
  let ingressSucceeded = false;

  if (parsed.data.hostname && parsed.data.serviceUrl) {
    const ingress = [
      {
        hostname: parsed.data.hostname,
        ...(parsed.data.pathPattern ? { path: parsed.data.pathPattern } : {}),
        service: parsed.data.serviceUrl,
      },
      { service: 'http_status:404' },
    ];
    try {
      await cloudflareRequest({
        connectionId: account.connectionId,
        cloudflareAccountId: account.id,
        userId: auth.session.user.id,
        correlationId,
        operation: 'tunnels.update_config',
        resourceType: 'tunnel_config',
        resourceId: remote.id,
        method: 'PUT',
        endpoint: `/accounts/${account.remoteAccountId}/cfd_tunnel/${remote.id}/configurations`,
        body: { config: { ingress } },
        source: 'web',
      });
      ingressSucceeded = true;

      const cfgJson = JSON.stringify({ ingress });
      db.insert(tunnelConfigurations)
        .values({
          id: crypto.randomUUID(),
          tunnelId: localTunnelId,
          version: 1,
          configJson: cfgJson,
          source: 'cloudflare',
          lastSyncedAt: new Date().toISOString(),
        })
        .run();
      db.insert(tunnelConfigurationVersions)
        .values({
          id: crypto.randomUUID(),
          tunnelId: localTunnelId,
          version: 1,
          configJson: cfgJson,
          changeSummary: `Initial hostname ${parsed.data.hostname} -> ${parsed.data.serviceUrl}`,
          source: 'local',
          createdBy: auth.session.user.id,
        })
        .run();
    } catch (err) {
      warnings.push(
        formatActionableCloudflareError(err, {
          operation: 'tunnels.update_config',
          accountName: account.name,
          domainName: zone?.name,
        }).summary,
      );
    }

    if (parsed.data.createDnsRecord && zone && (ingressSucceeded || parsed.data.createDnsOnIngressFailure)) {
      try {
        const dnsOutcome = await createOrVerifyTunnelDns({
          account,
          zone,
          localTunnelId,
          remoteTunnelId: remote.id,
          hostname: parsed.data.hostname,
          userId: auth.session.user.id,
          correlationId,
        });
        managedDnsId = dnsOutcome.dnsRecordId;
      } catch (err) {
        dnsError = formatActionableCloudflareError(err, {
          operation: 'dns_records.create',
          accountName: account.name,
          domainName: zone.name,
        });
        warnings.push(dnsError.summary);
      }
    } else if (parsed.data.createDnsRecord && zone && !ingressSucceeded) {
      warnings.push(
        `Skipped DNS CNAME creation for "${parsed.data.hostname}" because ingress configuration failed. Use Retry DNS Record after resolving the ingress error.`,
      );
    }

    db.insert(tunnelHostnames)
      .values({
        id: crypto.randomUUID(),
        tunnelId: localTunnelId,
        zoneId: zone?.id ?? null,
        hostname: parsed.data.hostname,
        pathPattern: parsed.data.pathPattern ?? null,
        serviceUrl: parsed.data.serviceUrl,
        ruleOrder: 0,
        managedDnsRecordId: managedDnsId,
      })
      .run();
  }

  // Step 4: Auto-start local managed connector so newly created tunnels connect immediately
  let connectorStarted = false;
  let connectorPid: number | null = null;
  let connectorError: string | null = null;
  if (parsed.data.registerLocalConnector && parsed.data.autoStartConnector && localConnectorId && tokenStored) {
    try {
      const started = startManagedConnector(localConnectorId);
      connectorStarted = true;
      connectorPid = started.pid;
    } catch (err) {
      connectorError = (err as Error).message;
      warnings.push(`Local connector could not be started automatically: ${connectorError}`);
    }
  }

  logAudit({
    userId: auth.session.user.id,
    action: 'cloudflare.tunnel.created',
    resourceType: 'cloudflare_tunnel',
    resourceId: localTunnelId,
    correlationId,
    metadata: {
      name: parsed.data.name,
      remoteTunnelId: remote.id,
      connectorStarted,
      partial: Boolean(dnsError || warnings.length > 0),
    },
    failClosed: true,
  });

  void synchronizeCloudflareConnection({
    connectionId: account.connectionId,
    scope: 'tunnels',
    trigger: 'post_mutation',
    source: 'web',
  }).catch(() => null);

  return jsonOk(
    {
      tunnelId: localTunnelId,
      remoteTunnelId: remote.id,
      name: remote.name,
      connectorStarted,
      connectorPid,
      connectorError,
      partial: Boolean(dnsError || warnings.length > 0),
      dnsCreated: Boolean(managedDnsId),
      dnsError,
      warnings,
    },
    {},
    dnsError || warnings.length > 0 ? 207 : 201,
  );
}

export async function DELETE(req: Request) {
  const auth = requireAuth(req, { permission: 'cloudflare.tunnels.manage' });
  if (!auth.ok) return auth.response;

  const parsed = z
    .object({
      tunnelId: z.string().uuid(),
      deleteManagedDns: z.boolean().default(false),
    })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Valid tunnelId required.', 400);

  const { db } = ensureDatabaseReady();
  const tunnel = db
    .select()
    .from(cloudflareTunnels)
    .where(eq(cloudflareTunnels.id, parsed.data.tunnelId))
    .get();
  if (!tunnel) return jsonError('NOT_FOUND', 'Tunnel not found.', 404);

  const account = db
    .select()
    .from(cloudflareAccounts)
    .where(eq(cloudflareAccounts.id, tunnel.accountId))
    .get();
  if (!account) return jsonError('NOT_FOUND', 'Associated account not found.', 404);

  // Stop any local managed connector first so no orphaned daemon remains running
  const localServices = db
    .select()
    .from(cloudflaredServices)
    .where(eq(cloudflaredServices.tunnelId, tunnel.id))
    .all();
  for (const svc of localServices) {
    try {
      stopManagedConnector(svc.id);
    } catch {
      // continue remote cleanup
    }
    removeManagedConnectorTokenFile(svc.connectorKey);
  }

  try {
    // Helper: clean up active remote connector connections on Cloudflare before tunnel deletion
    const cleanupConnections = async () => {
      try {
        await cloudflareRequest({
          connectionId: account.connectionId,
          cloudflareAccountId: account.id,
          userId: auth.session.user.id,
          operation: 'tunnels.cleanup_connections',
          resourceType: 'tunnel',
          resourceId: tunnel.remoteTunnelId,
          method: 'DELETE',
          endpoint: `/accounts/${account.remoteAccountId}/cfd_tunnel/${tunnel.remoteTunnelId}/connections`,
          maxRetries: 0,
          source: 'web',
        });
      } catch {
        // best-effort: tunnel may already have zero connections or token may lack connections delete scope
      }
    };

    await cleanupConnections();

    // Retry tunnel delete up to 3 times if Cloudflare reports CF_1022 (connections still draining)
    let deletedRemote = false;
    let lastDeleteErr: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await cloudflareRequest({
          connectionId: account.connectionId,
          cloudflareAccountId: account.id,
          userId: auth.session.user.id,
          operation: 'tunnels.delete',
          resourceType: 'tunnel',
          resourceId: tunnel.remoteTunnelId,
          method: 'DELETE',
          endpoint: `/accounts/${account.remoteAccountId}/cfd_tunnel/${tunnel.remoteTunnelId}`,
          maxRetries: 0,
          source: 'web',
        });
        deletedRemote = true;
        break;
      } catch (err) {
        lastDeleteErr = err;
        const isActiveConns =
          err instanceof CloudflareApiError &&
          (err.cfErrors.some((e) => e.code === 1022) ||
            err.message.toLowerCase().includes('active connections'));
        if (isActiveConns && attempt < 3) {
          await new Promise((r) => setTimeout(r, 1500));
          await cleanupConnections();
          continue;
        }
        throw err;
      }
    }
    if (!deletedRemote) {
      throw lastDeleteErr ?? new Error('Failed to delete remote Cloudflare tunnel.');
    }

    // ONLY delete Connect-managed DNS records AFTER remote tunnel deletion succeeds
    const dnsWarnings: string[] = [];
    if (parsed.data.deleteManagedDns) {
      const ownedRecords = db
        .select()
        .from(dnsRecords)
        .where(eq(dnsRecords.associatedTunnelId, tunnel.id))
        .all()
        .filter((r) => r.managedByHostqubix);
      for (const rec of ownedRecords) {
        const zone = db.select().from(cloudflareZones).where(eq(cloudflareZones.id, rec.zoneId)).get();
        if (!zone) continue;
        try {
          await cloudflareRequest({
            connectionId: account.connectionId,
            cloudflareAccountId: account.id,
            cloudflareZoneId: zone.id,
            userId: auth.session.user.id,
            operation: 'dns_records.delete_with_tunnel',
            resourceType: 'dns_record',
            resourceId: rec.remoteRecordId,
            method: 'DELETE',
            endpoint: `/zones/${zone.remoteZoneId}/dns_records/${rec.remoteRecordId}`,
            source: 'web',
          });
          db.delete(dnsRecords).where(eq(dnsRecords.id, rec.id)).run();
        } catch (err) {
          dnsWarnings.push(
            formatActionableCloudflareError(err, {
              operation: 'dns_records.delete',
              accountName: account.name,
              domainName: zone.name,
            }).summary,
          );
        }
      }
    }

    db.delete(cloudflareTunnels).where(eq(cloudflareTunnels.id, tunnel.id)).run();
    logAudit({
      userId: auth.session.user.id,
      action: 'cloudflare.tunnel.deleted',
      resourceType: 'cloudflare_tunnel',
      resourceId: tunnel.id,
      metadata: {
        deleteManagedDns: parsed.data.deleteManagedDns,
        dnsWarnings,
      },
      failClosed: true,
    });
    return jsonOk({ deleted: true, warnings: dnsWarnings });
  } catch (err) {
    const actionable = formatActionableCloudflareError(err, {
      operation: 'tunnels.delete',
      accountName: account.name,
    });
    return jsonError('TUNNEL_DELETE_FAILED', actionable.summary, actionable.httpStatus ?? 502, actionable);
  }
}
