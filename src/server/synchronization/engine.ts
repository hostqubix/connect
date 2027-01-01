import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { SYNC_INTERVALS_SECONDS } from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  accessApplications,
  accessPolicies,
  cloudflareAccounts,
  cloudflareConnections,
  cloudflareTunnels,
  cloudflareVirtualNetworks,
  cloudflareZones,
  dnsRecords,
  synchronizationItems,
  synchronizationRuns,
  synchronizationStates,
  tunnelConfigurations,
  tunnelConnectors,
  tunnelHostnames,
  tunnelRoutes,
} from '@/server/database/schema';
import {
  CloudflareApiError,
  cloudflarePaginatedGet,
  cloudflareRequest,
} from '@/server/cloudflare/client';

export interface SyncResult {
  runId: string;
  status: 'completed' | 'partial' | 'failed';
  itemsDiscovered: number;
  itemsUpdated: number;
  itemsDeleted: number;
  itemsFailed: number;
  errors: string[];
}

interface CfAccount {
  id: string;
  name: string;
  type?: string;
}

interface CfZone {
  id: string;
  name: string;
  status: string;
  paused?: boolean;
  type?: string;
  plan?: { name?: string };
  name_servers?: string[];
  account?: { id?: string; name?: string };
}

interface CfDnsRecord {
  id: string;
  type: string;
  name: string;
  content: string;
  ttl: number;
  proxied?: boolean;
  priority?: number;
  comment?: string;
}

interface CfTunnel {
  id: string;
  name: string;
  status?: string;
  tunnel_type?: string;
  config_src?: string;
  conns_active_at?: string | null;
  conns_inactive_at?: string | null;
  created_at?: string | null;
  deleted_at?: string | null;
  metadata?: Record<string, unknown>;
  connections?: Array<{
    id?: string;
    uuid?: string;
    client_id?: string;
    client_version?: string;
    colo_name?: string;
    opened_at?: string;
    origin_ip?: string;
    is_pending_reconnect?: boolean;
  }>;
}

interface CfTunnelConfig {
  version?: number;
  config?: {
    ingress?: Array<{
      hostname?: string;
      path?: string;
      service: string;
      originRequest?: Record<string, unknown>;
    }>;
    'warp-routing'?: { enabled?: boolean };
  };
  source?: string;
}

interface CfVnet {
  id: string;
  name: string;
  comment?: string;
  is_default_network?: boolean;
}

interface CfRoute {
  id: string;
  network: string;
  tunnel_id?: string;
  virtual_network_id?: string;
  comment?: string;
}

interface CfAccessApp {
  id: string;
  name: string;
  domain: string;
  type?: string;
  session_duration?: string;
  allowed_idps?: string[];
  policies?: Array<{
    id: string;
    name: string;
    decision: string;
    precedence?: number;
    include?: unknown[];
    exclude?: unknown[];
    require?: unknown[];
  }>;
}

const activeSyncs = new Set<string>();

function addSyncItem(
  runId: string,
  resourceType: string,
  resourceId: string | null,
  action: 'discovered' | 'updated' | 'unchanged' | 'deleted_remote' | 'permission_denied' | 'failed',
  message?: string,
): void {
  const { db } = ensureDatabaseReady();
  db.insert(synchronizationItems)
    .values({
      id: crypto.randomUUID(),
      runId,
      resourceType,
      resourceId,
      action,
      message: message ?? null,
    })
    .run();
}

function updateSyncState(
  connectionId: string,
  resourceType: string,
  intervalSeconds: number,
  status: string,
  failed: boolean,
): void {
  const { db } = ensureDatabaseReady();
  const now = new Date();
  const jitter = Math.floor(Math.random() * Math.min(15, intervalSeconds * 0.1));
  const nextSyncAt = new Date(now.getTime() + (intervalSeconds + jitter) * 1000).toISOString();

  const existing = db
    .select()
    .from(synchronizationStates)
    .where(
      and(
        eq(synchronizationStates.connectionId, connectionId),
        eq(synchronizationStates.resourceType, resourceType),
      ),
    )
    .get();

  if (existing) {
    db.update(synchronizationStates)
      .set({
        lastSyncedAt: failed ? existing.lastSyncedAt : now.toISOString(),
        nextSyncAt,
        lastStatus: status,
        consecutiveFailures: failed ? existing.consecutiveFailures + 1 : 0,
        updatedAt: now.toISOString(),
      })
      .where(eq(synchronizationStates.id, existing.id))
      .run();
  } else {
    db.insert(synchronizationStates)
      .values({
        id: crypto.randomUUID(),
        connectionId,
        resourceType,
        intervalSeconds,
        lastSyncedAt: failed ? null : now.toISOString(),
        nextSyncAt,
        lastStatus: status,
        consecutiveFailures: failed ? 1 : 0,
      })
      .run();
  }
}

const SYNC_LEASE_MS = 5 * 60_000;

function acquireSyncLease(connectionId: string, scope: string, runId: string): boolean {
  const { sqlite } = ensureDatabaseReady();
  const leaseResource = `sync_lease:${scope}`;
  const now = new Date();
  const nowIso = now.toISOString();
  const leaseUntil = new Date(now.getTime() + SYNC_LEASE_MS).toISOString();

  return sqlite
    .transaction(() => {
      const existing = sqlite
        .prepare(
          'SELECT id, next_sync_at, last_status FROM synchronization_states WHERE connection_id = ? AND resource_type = ?',
        )
        .get(connectionId, leaseResource) as
        | { id: string; next_sync_at: string | null; last_status: string | null }
        | undefined;

      if (
        existing &&
        existing.last_status === 'running' &&
        existing.next_sync_at &&
        existing.next_sync_at > nowIso
      ) {
        return false;
      }

      if (existing) {
        sqlite
          .prepare(
            "UPDATE synchronization_states SET last_status = 'running', last_synced_at = ?, next_sync_at = ?, updated_at = ? WHERE id = ?",
          )
          .run(runId, leaseUntil, nowIso, existing.id);
      } else {
        sqlite
          .prepare(
            `INSERT INTO synchronization_states
             (id, connection_id, resource_type, interval_seconds, last_synced_at, next_sync_at, last_status, consecutive_failures, updated_at)
             VALUES (?, ?, ?, 300, ?, ?, 'running', 0, ?)`,
          )
          .run(crypto.randomUUID(), connectionId, leaseResource, runId, leaseUntil, nowIso);
      }
      return true;
    })
    .immediate();
}

function releaseSyncLease(connectionId: string, scope: string, runId: string): void {
  try {
    const { sqlite } = ensureDatabaseReady();
    const leaseResource = `sync_lease:${scope}`;
    sqlite
      .prepare(
        "UPDATE synchronization_states SET last_status = 'idle', next_sync_at = NULL, updated_at = ? WHERE connection_id = ? AND resource_type = ? AND last_synced_at = ?",
      )
      .run(new Date().toISOString(), connectionId, leaseResource, runId);
  } catch {
    // non-fatal
  }
}

export async function synchronizeCloudflareConnection(params: {
  connectionId: string;
  scope?: 'full' | 'accounts' | 'zones' | 'tunnels' | 'dns' | 'routes' | 'access';
  trigger?: 'initial' | 'scheduled' | 'manual' | 'post_mutation';
  source?: 'web' | 'worker' | 'cli' | 'sync' | 'oauth';
  correlationId?: string;
  userId?: string | null;
  backgroundJobId?: string | null;
}): Promise<SyncResult> {
  const scope = params.scope ?? 'full';
  const lockKey = `${params.connectionId}:${scope}`;
  if (activeSyncs.has(lockKey)) {
    throw new Error('A synchronization for this connection and scope is already running.');
  }

  const runId = crypto.randomUUID();
  if (!acquireSyncLease(params.connectionId, scope, runId)) {
    throw new Error('A synchronization for this connection and scope is already running in another process.');
  }

  activeSyncs.add(lockKey);
  const { db } = ensureDatabaseReady();
  const correlationId = params.correlationId ?? crypto.randomUUID();
  const now = new Date().toISOString();

  db.insert(synchronizationRuns)
    .values({
      id: runId,
      connectionId: params.connectionId,
      scope,
      trigger: params.trigger ?? 'manual',
      correlationId,
      status: 'running',
      startedAt: now,
    })
    .run();

  let itemsDiscovered = 0;
  let itemsUpdated = 0;
  let itemsDeleted = 0;
  let itemsFailed = 0;
  const errors: string[] = [];

  const reqBase = {
    connectionId: params.connectionId,
    correlationId,
    synchronizationRunId: runId,
    backgroundJobId: params.backgroundJobId ?? null,
    userId: params.userId ?? null,
    source: params.source ?? 'sync',
  };

  try {
    // 1. Accounts
    if (scope === 'full' || scope === 'accounts' || scope === 'tunnels' || scope === 'routes' || scope === 'access') {
      try {
        const accounts = await cloudflarePaginatedGet<CfAccount>({
          ...reqBase,
          operation: 'accounts.list',
          resourceType: 'account',
          endpoint: '/accounts',
        });

        const seenRemoteIds = new Set<string>();
        for (const acc of accounts) {
          seenRemoteIds.add(acc.id);
          const existing = db
            .select()
            .from(cloudflareAccounts)
            .where(
              and(
                eq(cloudflareAccounts.connectionId, params.connectionId),
                eq(cloudflareAccounts.remoteAccountId, acc.id),
              ),
            )
            .get();

          if (existing) {
            db.update(cloudflareAccounts)
              .set({
                name: acc.name,
                type: acc.type ?? existing.type,
                syncStatus: 'synced',
                lastSyncedAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              })
              .where(eq(cloudflareAccounts.id, existing.id))
              .run();
            itemsUpdated++;
            addSyncItem(runId, 'account', acc.id, 'updated');
          } else {
            db.insert(cloudflareAccounts)
              .values({
                id: crypto.randomUUID(),
                connectionId: params.connectionId,
                remoteAccountId: acc.id,
                name: acc.name,
                type: acc.type ?? null,
                syncStatus: 'synced',
                lastSyncedAt: new Date().toISOString(),
              })
              .run();
            itemsDiscovered++;
            addSyncItem(runId, 'account', acc.id, 'discovered');
          }
        }

        // Only mark accounts deleted on successful full account listing
        if (scope === 'full' || scope === 'accounts') {
          const localAccounts = db
            .select()
            .from(cloudflareAccounts)
            .where(eq(cloudflareAccounts.connectionId, params.connectionId))
            .all();
          for (const loc of localAccounts) {
            if (!seenRemoteIds.has(loc.remoteAccountId)) {
              db.update(cloudflareAccounts)
                .set({ syncStatus: 'deleted_remote', updatedAt: new Date().toISOString() })
                .where(eq(cloudflareAccounts.id, loc.id))
                .run();
              itemsDeleted++;
              addSyncItem(runId, 'account', loc.remoteAccountId, 'deleted_remote');
            }
          }
        }
        updateSyncState(params.connectionId, 'accounts', SYNC_INTERVALS_SECONDS.accounts, 'synced', false);
      } catch (err) {
        itemsFailed++;
        const isPerm = err instanceof CloudflareApiError && (err.statusCode === 403 || err.statusCode === 401);
        errors.push(`Accounts sync: ${(err as Error).message}`);
        addSyncItem(runId, 'account', null, isPerm ? 'permission_denied' : 'failed', (err as Error).message);
        updateSyncState(params.connectionId, 'accounts', SYNC_INTERVALS_SECONDS.accounts, isPerm ? 'permission_denied' : 'failed', true);
      }
    }

    let localAccounts = db
      .select()
      .from(cloudflareAccounts)
      .where(eq(cloudflareAccounts.connectionId, params.connectionId))
      .all();

    // 2. Zones
    if (scope === 'full' || scope === 'zones' || scope === 'dns') {
      try {
        const zones = await cloudflarePaginatedGet<CfZone>({
          ...reqBase,
          operation: 'zones.list',
          resourceType: 'zone',
          endpoint: '/zones',
        });

        const accountMap = new Map(localAccounts.map((a) => [a.remoteAccountId, a.id]));
        const seenZones = new Set<string>();

        for (const z of zones) {
          seenZones.add(z.id);

          // Automatically infer account when GET /accounts returns [] (missing Account Settings: Read)
          if (z.account?.id && !accountMap.has(z.account.id)) {
            const inferredId = crypto.randomUUID();
            const existingInferred = db
              .select()
              .from(cloudflareAccounts)
              .where(
                and(
                  eq(cloudflareAccounts.connectionId, params.connectionId),
                  eq(cloudflareAccounts.remoteAccountId, z.account.id),
                ),
              )
              .get();

            if (existingInferred) {
              accountMap.set(z.account.id, existingInferred.id);
              db.update(cloudflareAccounts)
                .set({
                  name: z.account.name || existingInferred.name,
                  syncStatus: 'synced',
                  lastSyncedAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                })
                .where(eq(cloudflareAccounts.id, existingInferred.id))
                .run();
            } else {
              db.insert(cloudflareAccounts)
                .values({
                  id: inferredId,
                  connectionId: params.connectionId,
                  remoteAccountId: z.account.id,
                  name: z.account.name || `Account ${z.account.id.slice(0, 8)}`,
                  syncStatus: 'synced',
                  lastSyncedAt: new Date().toISOString(),
                })
                .run();
              accountMap.set(z.account.id, inferredId);
              itemsDiscovered++;
              addSyncItem(runId, 'account', z.account.id, 'discovered', 'Inferred from zone metadata');
            }
          }

          const localAccountId = z.account?.id ? accountMap.get(z.account.id) ?? null : null;
          const existing = db
            .select()
            .from(cloudflareZones)
            .where(
              and(
                eq(cloudflareZones.connectionId, params.connectionId),
                eq(cloudflareZones.remoteZoneId, z.id),
              ),
            )
            .get();

          if (existing) {
            db.update(cloudflareZones)
              .set({
                accountId: localAccountId ?? existing.accountId,
                name: z.name,
                status: z.status,
                paused: Boolean(z.paused),
                type: z.type ?? null,
                planName: z.plan?.name ?? null,
                nameServersJson: JSON.stringify(z.name_servers ?? []),
                syncStatus: 'synced',
                lastSyncedAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              })
              .where(eq(cloudflareZones.id, existing.id))
              .run();
            itemsUpdated++;
            addSyncItem(runId, 'zone', z.id, 'updated');
          } else {
            db.insert(cloudflareZones)
              .values({
                id: crypto.randomUUID(),
                connectionId: params.connectionId,
                accountId: localAccountId,
                remoteZoneId: z.id,
                name: z.name,
                status: z.status,
                paused: Boolean(z.paused),
                type: z.type ?? null,
                planName: z.plan?.name ?? null,
                nameServersJson: JSON.stringify(z.name_servers ?? []),
                syncStatus: 'synced',
                lastSyncedAt: new Date().toISOString(),
              })
              .run();
            itemsDiscovered++;
            addSyncItem(runId, 'zone', z.id, 'discovered');
          }
        }

        const existingZones = db
          .select()
          .from(cloudflareZones)
          .where(eq(cloudflareZones.connectionId, params.connectionId))
          .all();
        for (const ez of existingZones) {
          if (!seenZones.has(ez.remoteZoneId)) {
            db.update(cloudflareZones)
              .set({ syncStatus: 'deleted_remote', updatedAt: new Date().toISOString() })
              .where(eq(cloudflareZones.id, ez.id))
              .run();
            itemsDeleted++;
          }
        }
        updateSyncState(params.connectionId, 'zones', SYNC_INTERVALS_SECONDS.zones, 'synced', false);
      } catch (err) {
        itemsFailed++;
        const isPerm = err instanceof CloudflareApiError && err.statusCode === 403;
        errors.push(`Zones sync: ${(err as Error).message}`);
        addSyncItem(runId, 'zone', null, isPerm ? 'permission_denied' : 'failed', (err as Error).message);
        updateSyncState(params.connectionId, 'zones', SYNC_INTERVALS_SECONDS.zones, isPerm ? 'permission_denied' : 'failed', true);
      }
    }

    // Refresh account list so inferred accounts from zones are used for tunnel/route/access sync
    localAccounts = db
      .select()
      .from(cloudflareAccounts)
      .where(eq(cloudflareAccounts.connectionId, params.connectionId))
      .all();

    // 3. DNS Records per zone
    if (scope === 'full' || scope === 'dns') {
      const localZones = db
        .select()
        .from(cloudflareZones)
        .where(eq(cloudflareZones.connectionId, params.connectionId))
        .all();

      for (const zone of localZones) {
        if (zone.syncStatus === 'deleted_remote') continue;
        try {
          const records = await cloudflarePaginatedGet<CfDnsRecord>({
            ...reqBase,
            cloudflareZoneId: zone.id,
            operation: 'dns_records.list',
            resourceType: 'dns_record',
            endpoint: `/zones/${zone.remoteZoneId}/dns_records`,
          });

          const seen = new Set<string>();
          for (const rec of records) {
            seen.add(rec.id);
            const existing = db
              .select()
              .from(dnsRecords)
              .where(
                and(eq(dnsRecords.zoneId, zone.id), eq(dnsRecords.remoteRecordId, rec.id)),
              )
              .get();

            if (existing) {
              db.update(dnsRecords)
                .set({
                  type: rec.type,
                  name: rec.name,
                  content: rec.content,
                  ttl: rec.ttl,
                  proxied: Boolean(rec.proxied),
                  priority: rec.priority ?? null,
                  comment: rec.comment ?? null,
                  syncStatus: 'synced',
                  lastSyncedAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                })
                .where(eq(dnsRecords.id, existing.id))
                .run();
              itemsUpdated++;
            } else {
              db.insert(dnsRecords)
                .values({
                  id: crypto.randomUUID(),
                  zoneId: zone.id,
                  remoteRecordId: rec.id,
                  type: rec.type,
                  name: rec.name,
                  content: rec.content,
                  ttl: rec.ttl,
                  proxied: Boolean(rec.proxied),
                  priority: rec.priority ?? null,
                  comment: rec.comment ?? null,
                  syncStatus: 'synced',
                  lastSyncedAt: new Date().toISOString(),
                })
                .run();
              itemsDiscovered++;
            }
          }

          const existingRecs = db
            .select()
            .from(dnsRecords)
            .where(eq(dnsRecords.zoneId, zone.id))
            .all();
          for (const er of existingRecs) {
            if (!seen.has(er.remoteRecordId)) {
              db.delete(dnsRecords).where(eq(dnsRecords.id, er.id)).run();
              itemsDeleted++;
            }
          }
        } catch (err) {
          itemsFailed++;
          const isPerm = err instanceof CloudflareApiError && err.statusCode === 403;
          errors.push(`DNS sync (${zone.name}): ${(err as Error).message}`);
          addSyncItem(
            runId,
            'dns_record',
            zone.remoteZoneId,
            isPerm ? 'permission_denied' : 'failed',
            (err as Error).message,
          );
        }
      }
      updateSyncState(params.connectionId, 'dns_records', SYNC_INTERVALS_SECONDS.dnsRecords, 'synced', false);
    }

    // 4. Tunnels, configurations, hostnames, connectors
    const localZonesAll = db
      .select()
      .from(cloudflareZones)
      .where(eq(cloudflareZones.connectionId, params.connectionId))
      .all();

    if (scope === 'full' || scope === 'tunnels') {
      for (const account of localAccounts) {
        if (account.syncStatus === 'deleted_remote') continue;
        try {
          const tunnels = await cloudflarePaginatedGet<CfTunnel>({
            ...reqBase,
            cloudflareAccountId: account.id,
            operation: 'tunnels.list',
            resourceType: 'tunnel',
            endpoint: `/accounts/${account.remoteAccountId}/cfd_tunnel`,
            query: { is_deleted: false },
          });

          const seenTunnels = new Set<string>();
          for (const t of tunnels) {
            seenTunnels.add(t.id);
            let localTunnel = db
              .select()
              .from(cloudflareTunnels)
              .where(
                and(
                  eq(cloudflareTunnels.accountId, account.id),
                  eq(cloudflareTunnels.remoteTunnelId, t.id),
                ),
              )
              .get();

            const status = t.status || 'inactive';
            if (localTunnel) {
              db.update(cloudflareTunnels)
                .set({
                  name: t.name,
                  status,
                  tunnelType: t.tunnel_type ?? 'cfd_tunnel',
                  configSrc: t.config_src ?? 'cloudflare',
                  connsActiveAt: t.conns_active_at ?? null,
                  connsInactiveAt: t.conns_inactive_at ?? null,
                  remoteCreatedAt: t.created_at ?? null,
                  remoteDeletedAt: t.deleted_at ?? null,
                  metadataJson: JSON.stringify(t.metadata ?? {}),
                  syncStatus: 'synced',
                  lastSyncedAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                })
                .where(eq(cloudflareTunnels.id, localTunnel.id))
                .run();
              itemsUpdated++;
            } else {
              const newId = crypto.randomUUID();
              db.insert(cloudflareTunnels)
                .values({
                  id: newId,
                  connectionId: params.connectionId,
                  accountId: account.id,
                  remoteTunnelId: t.id,
                  name: t.name,
                  status,
                  tunnelType: t.tunnel_type ?? 'cfd_tunnel',
                  configSrc: t.config_src ?? 'cloudflare',
                  connsActiveAt: t.conns_active_at ?? null,
                  connsInactiveAt: t.conns_inactive_at ?? null,
                  remoteCreatedAt: t.created_at ?? null,
                  remoteDeletedAt: t.deleted_at ?? null,
                  metadataJson: JSON.stringify(t.metadata ?? {}),
                  syncStatus: 'synced',
                  lastSyncedAt: new Date().toISOString(),
                })
                .run();
              localTunnel = db
                .select()
                .from(cloudflareTunnels)
                .where(eq(cloudflareTunnels.id, newId))
                .get();
              itemsDiscovered++;
              addSyncItem(runId, 'tunnel', t.id, 'discovered');
            }

            if (!localTunnel) continue;

            // Sync connectors from tunnel connections array
            const conns = t.connections ?? [];
            const seenConnectorIds = new Set<string>();
            for (const c of conns) {
              const remoteConnId = c.client_id || c.uuid || c.id;
              if (!remoteConnId) continue;
              seenConnectorIds.add(remoteConnId);
              const existingConn = db
                .select()
                .from(tunnelConnectors)
                .where(
                  and(
                    eq(tunnelConnectors.tunnelId, localTunnel.id),
                    eq(tunnelConnectors.remoteConnectorId, remoteConnId),
                  ),
                )
                .get();

              if (existingConn) {
                db.update(tunnelConnectors)
                  .set({
                    clientVersion: c.client_version ?? existingConn.clientVersion,
                    openedAt: c.opened_at ?? existingConn.openedAt,
                    status: 'connected',
                    connectionsJson: JSON.stringify([c]),
                    lastSyncedAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                  })
                  .where(eq(tunnelConnectors.id, existingConn.id))
                  .run();
              } else {
                db.insert(tunnelConnectors)
                  .values({
                    id: crypto.randomUUID(),
                    tunnelId: localTunnel.id,
                    remoteConnectorId: remoteConnId,
                    clientVersion: c.client_version ?? null,
                    openedAt: c.opened_at ?? null,
                    status: 'connected',
                    connectionsJson: JSON.stringify([c]),
                    lastSyncedAt: new Date().toISOString(),
                  })
                  .run();
              }
            }

            const existingConnectors = db
              .select()
              .from(tunnelConnectors)
              .where(eq(tunnelConnectors.tunnelId, localTunnel.id))
              .all();
            for (const ec of existingConnectors) {
              if (!seenConnectorIds.has(ec.remoteConnectorId)) {
                db.update(tunnelConnectors)
                  .set({ status: 'disconnected', updatedAt: new Date().toISOString() })
                  .where(eq(tunnelConnectors.id, ec.id))
                  .run();
              }
            }

            // Sync remotely managed configuration & hostnames
            if ((t.config_src ?? 'cloudflare') === 'cloudflare') {
              try {
                const cfgRes = await cloudflareRequest<CfTunnelConfig>({
                  ...reqBase,
                  cloudflareAccountId: account.id,
                  operation: 'tunnels.get_config',
                  resourceType: 'tunnel_config',
                  resourceId: t.id,
                  endpoint: `/accounts/${account.remoteAccountId}/cfd_tunnel/${t.id}/configurations`,
                });
                const cfg = cfgRes.result;
                if (cfg?.config) {
                  const cfgJson = JSON.stringify(cfg.config);
                  const existingCfg = db
                    .select()
                    .from(tunnelConfigurations)
                    .where(eq(tunnelConfigurations.tunnelId, localTunnel.id))
                    .get();

                  if (existingCfg) {
                    db.update(tunnelConfigurations)
                      .set({
                        version: cfg.version ?? existingCfg.version,
                        configJson: cfgJson,
                        warpRoutingEnabled: Boolean(cfg.config['warp-routing']?.enabled),
                        lastSyncedAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString(),
                      })
                      .where(eq(tunnelConfigurations.id, existingCfg.id))
                      .run();
                  } else {
                    db.insert(tunnelConfigurations)
                      .values({
                        id: crypto.randomUUID(),
                        tunnelId: localTunnel.id,
                        version: cfg.version ?? 1,
                        configJson: cfgJson,
                        warpRoutingEnabled: Boolean(cfg.config['warp-routing']?.enabled),
                        source: cfg.source ?? 'cloudflare',
                        lastSyncedAt: new Date().toISOString(),
                      })
                      .run();
                  }

                  // Non-destructive upsert preserving existing IDs and gateway/monitoring relationships
                  const prevHosts = db
                    .select()
                    .from(tunnelHostnames)
                    .where(eq(tunnelHostnames.tunnelId, localTunnel.id))
                    .all();
                  const prevMap = new Map(
                    prevHosts.map((h) => [`${h.hostname}|${h.pathPattern ?? ''}`, h]),
                  );
                  const seenHostIds = new Set<string>();

                  const ingress = cfg.config.ingress ?? [];
                  ingress.forEach((rule, idx) => {
                    if (!rule.hostname) return; // skip catch-all
                    const key = `${rule.hostname}|${rule.path ?? ''}`;
                    const prev = prevMap.get(key);
                    const matchedZone = localZonesAll.find(
                      (z) =>
                        rule.hostname === z.name ||
                        (rule.hostname?.endsWith(`.${z.name}`) ?? false),
                    );
                    if (prev) {
                      seenHostIds.add(prev.id);
                      db.update(tunnelHostnames)
                        .set({
                          zoneId: matchedZone?.id ?? prev.zoneId,
                          serviceUrl: rule.service,
                          originRequestJson: JSON.stringify(rule.originRequest ?? {}),
                          ruleOrder: idx,
                          updatedAt: new Date().toISOString(),
                        })
                        .where(eq(tunnelHostnames.id, prev.id))
                        .run();
                    } else {
                      const newHostId = crypto.randomUUID();
                      seenHostIds.add(newHostId);
                      db.insert(tunnelHostnames)
                        .values({
                          id: newHostId,
                          tunnelId: localTunnel.id,
                          zoneId: matchedZone?.id ?? null,
                          hostname: rule.hostname,
                          pathPattern: rule.path ?? null,
                          serviceUrl: rule.service,
                          originRequestJson: JSON.stringify(rule.originRequest ?? {}),
                          ruleOrder: idx,
                          gatewayEnabled: false,
                          originalServiceUrl: null,
                          managedDnsRecordId: null,
                        })
                        .run();
                    }
                  });

                  for (const oldHost of prevHosts) {
                    if (!seenHostIds.has(oldHost.id)) {
                      db.delete(tunnelHostnames)
                        .where(eq(tunnelHostnames.id, oldHost.id))
                        .run();
                    }
                  }
                }
              } catch (err) {
                itemsFailed++;
                errors.push(`Tunnel config (${t.name}): ${(err as Error).message}`);
              }
            }
          }

          const existingLocalTunnels = db
            .select()
            .from(cloudflareTunnels)
            .where(eq(cloudflareTunnels.accountId, account.id))
            .all();
          for (const elt of existingLocalTunnels) {
            if (!seenTunnels.has(elt.remoteTunnelId)) {
              db.update(cloudflareTunnels)
                .set({ syncStatus: 'deleted_remote', updatedAt: new Date().toISOString() })
                .where(eq(cloudflareTunnels.id, elt.id))
                .run();
              itemsDeleted++;
            }
          }
        } catch (err) {
          itemsFailed++;
          const isPerm = err instanceof CloudflareApiError && err.statusCode === 403;
          errors.push(`Tunnels sync (${account.name}): ${(err as Error).message}`);
          addSyncItem(
            runId,
            'tunnel',
            account.remoteAccountId,
            isPerm ? 'permission_denied' : 'failed',
            (err as Error).message,
          );
        }
      }
      updateSyncState(params.connectionId, 'tunnels', SYNC_INTERVALS_SECONDS.tunnelStatus, 'synced', false);
    }

    // 5. Virtual Networks & Private Routes
    if (scope === 'full' || scope === 'routes') {
      for (const account of localAccounts) {
        if (account.syncStatus === 'deleted_remote') continue;
        try {
          const vnets = await cloudflarePaginatedGet<CfVnet>({
            ...reqBase,
            cloudflareAccountId: account.id,
            operation: 'virtual_networks.list',
            resourceType: 'virtual_network',
            endpoint: `/accounts/${account.remoteAccountId}/teamnet/virtual_networks`,
          });

          const vnetMap = new Map<string, string>();
          for (const v of vnets) {
            const existing = db
              .select()
              .from(cloudflareVirtualNetworks)
              .where(
                and(
                  eq(cloudflareVirtualNetworks.accountId, account.id),
                  eq(cloudflareVirtualNetworks.remoteVnetId, v.id),
                ),
              )
              .get();
            const localId = existing?.id ?? crypto.randomUUID();
            vnetMap.set(v.id, localId);
            if (existing) {
              db.update(cloudflareVirtualNetworks)
                .set({
                  name: v.name,
                  comment: v.comment ?? null,
                  isDefault: Boolean(v.is_default_network),
                  lastSyncedAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                })
                .where(eq(cloudflareVirtualNetworks.id, localId))
                .run();
            } else {
              db.insert(cloudflareVirtualNetworks)
                .values({
                  id: localId,
                  accountId: account.id,
                  remoteVnetId: v.id,
                  name: v.name,
                  comment: v.comment ?? null,
                  isDefault: Boolean(v.is_default_network),
                  lastSyncedAt: new Date().toISOString(),
                })
                .run();
              itemsDiscovered++;
            }
          }

          const routes = await cloudflarePaginatedGet<CfRoute>({
            ...reqBase,
            cloudflareAccountId: account.id,
            operation: 'tunnel_routes.list',
            resourceType: 'tunnel_route',
            endpoint: `/accounts/${account.remoteAccountId}/teamnet/routes`,
          });

          const tunnels = db
            .select()
            .from(cloudflareTunnels)
            .where(eq(cloudflareTunnels.accountId, account.id))
            .all();
          const tunnelMap = new Map(tunnels.map((t) => [t.remoteTunnelId, t.id]));

          db.delete(tunnelRoutes).where(eq(tunnelRoutes.accountId, account.id)).run();
          for (const r of routes) {
            db.insert(tunnelRoutes)
              .values({
                id: crypto.randomUUID(),
                accountId: account.id,
                tunnelId: r.tunnel_id ? tunnelMap.get(r.tunnel_id) ?? null : null,
                virtualNetworkId: r.virtual_network_id ? vnetMap.get(r.virtual_network_id) ?? null : null,
                remoteRouteId: r.id,
                networkCidr: r.network,
                comment: r.comment ?? null,
                syncStatus: 'synced',
                lastSyncedAt: new Date().toISOString(),
              })
              .run();
            itemsDiscovered++;
          }
        } catch (err) {
          // Many tokens don't grant Zero Trust teamnet scopes; record as permission_denied cleanly
          const isPerm = err instanceof CloudflareApiError && err.statusCode === 403;
          if (!isPerm) itemsFailed++;
          addSyncItem(
            runId,
            'tunnel_route',
            account.remoteAccountId,
            isPerm ? 'permission_denied' : 'failed',
            (err as Error).message,
          );
          if (!isPerm) errors.push(`Private routes (${account.name}): ${(err as Error).message}`);
        }
      }
      updateSyncState(params.connectionId, 'private_routes', SYNC_INTERVALS_SECONDS.privateRoutes, 'synced', false);
    }

    // 6. Access Applications & Policies
    if (scope === 'full' || scope === 'access') {
      for (const account of localAccounts) {
        if (account.syncStatus === 'deleted_remote') continue;
        try {
          const apps = await cloudflarePaginatedGet<CfAccessApp>({
            ...reqBase,
            cloudflareAccountId: account.id,
            operation: 'access_apps.list',
            resourceType: 'access_application',
            endpoint: `/accounts/${account.remoteAccountId}/access/apps`,
          });

          for (const app of apps) {
            const existing = db
              .select()
              .from(accessApplications)
              .where(
                and(
                  eq(accessApplications.accountId, account.id),
                  eq(accessApplications.remoteAppId, app.id),
                ),
              )
              .get();
            const appId = existing?.id ?? crypto.randomUUID();
            if (existing) {
              db.update(accessApplications)
                .set({
                  name: app.name,
                  domain: app.domain,
                  type: app.type ?? 'self_hosted',
                  sessionDuration: app.session_duration ?? null,
                  allowedIdpsJson: JSON.stringify(app.allowed_idps ?? []),
                  lastSyncedAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                })
                .where(eq(accessApplications.id, appId))
                .run();
            } else {
              db.insert(accessApplications)
                .values({
                  id: appId,
                  accountId: account.id,
                  remoteAppId: app.id,
                  name: app.name,
                  domain: app.domain,
                  type: app.type ?? 'self_hosted',
                  sessionDuration: app.session_duration ?? null,
                  allowedIdpsJson: JSON.stringify(app.allowed_idps ?? []),
                  lastSyncedAt: new Date().toISOString(),
                })
                .run();
              itemsDiscovered++;
            }

            if (Array.isArray(app.policies)) {
              db.delete(accessPolicies).where(eq(accessPolicies.applicationId, appId)).run();
              for (const pol of app.policies) {
                db.insert(accessPolicies)
                  .values({
                    id: crypto.randomUUID(),
                    applicationId: appId,
                    remotePolicyId: pol.id,
                    name: pol.name,
                    decision: pol.decision,
                    precedence: pol.precedence ?? 1,
                    includeJson: JSON.stringify(pol.include ?? []),
                    excludeJson: JSON.stringify(pol.exclude ?? []),
                    requireJson: JSON.stringify(pol.require ?? []),
                    lastSyncedAt: new Date().toISOString(),
                  })
                  .run();
              }
            }
          }
        } catch (err) {
          const isPerm = err instanceof CloudflareApiError && err.statusCode === 403;
          if (!isPerm) itemsFailed++;
          addSyncItem(
            runId,
            'access_application',
            account.remoteAccountId,
            isPerm ? 'permission_denied' : 'failed',
            (err as Error).message,
          );
        }
      }
      updateSyncState(params.connectionId, 'access_resources', SYNC_INTERVALS_SECONDS.accessResources, 'synced', false);
    }

    const finalStatus: SyncResult['status'] =
      itemsFailed === 0 ? 'completed' : itemsDiscovered + itemsUpdated > 0 ? 'partial' : 'failed';

    db.update(synchronizationRuns)
      .set({
        status: finalStatus,
        itemsDiscovered,
        itemsUpdated,
        itemsDeleted,
        itemsFailed,
        errorSummary: errors.length > 0 ? errors.join(' | ').slice(0, 2000) : null,
        completedAt: new Date().toISOString(),
      })
      .where(eq(synchronizationRuns.id, runId))
      .run();

    db.update(cloudflareConnections)
      .set({
        lastSyncAt: new Date().toISOString(),
        lastError: errors.length > 0 ? errors[0] : null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(cloudflareConnections.id, params.connectionId))
      .run();

    return {
      runId,
      status: finalStatus,
      itemsDiscovered,
      itemsUpdated,
      itemsDeleted,
      itemsFailed,
      errors,
    };
  } finally {
    activeSyncs.delete(lockKey);
    releaseSyncLease(params.connectionId, scope, runId);
  }
}
