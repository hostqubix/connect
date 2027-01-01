import { eq } from 'drizzle-orm';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { cloudflareConnections } from '@/server/database/schema';
import { cloudflareRequest } from './client';

export interface DetectedCapabilities {
  accountsRead: boolean;
  zonesRead: boolean;
  dnsRead: boolean;
  tunnelsRead: boolean;
  zeroTrustRoutesRead: boolean;
  accessRead: boolean;
  checkedAt: string;
  warnings: string[];
}

export async function probeConnectionCapabilities(connectionId: string): Promise<DetectedCapabilities> {
  const caps: DetectedCapabilities = {
    accountsRead: false,
    zonesRead: false,
    dnsRead: false,
    tunnelsRead: false,
    zeroTrustRoutesRead: false,
    accessRead: false,
    checkedAt: new Date().toISOString(),
    warnings: [],
  };

  let firstAccountId: string | null = null;
  let firstZoneId: string | null = null;
  let firstZoneName: string | null = null;

  try {
    const accs = await cloudflareRequest<Array<{ id: string }>>({
      connectionId,
      operation: 'capabilities.accounts',
      endpoint: '/accounts',
      query: { per_page: 1 },
      maxRetries: 0,
      source: 'web',
    });
    firstAccountId = accs.result?.[0]?.id ?? null;
    caps.accountsRead = Boolean(firstAccountId);
  } catch {
    caps.warnings.push('Missing Account → Account Settings → Read permission.');
  }

  try {
    const zones = await cloudflareRequest<
      Array<{ id: string; name: string; account?: { id?: string; name?: string } }>
    >({
      connectionId,
      operation: 'capabilities.zones',
      endpoint: '/zones',
      query: { per_page: 1 },
      maxRetries: 0,
      source: 'web',
    });
    caps.zonesRead = true;
    const firstZone = zones.result?.[0];
    firstZoneId = firstZone?.id ?? null;
    firstZoneName = firstZone?.name ?? null;

    // Fallback: tokens without Account Settings: Read return [] from /accounts,
    // but Cloudflare embeds account.id directly on every zone object.
    if (!firstAccountId && firstZone?.account?.id) {
      firstAccountId = firstZone.account.id;
      caps.warnings.push(
        'GET /accounts returned empty (missing Account → Account Settings → Read). Account ID was inferred from your zones so tunnel operations still work.',
      );
    }
  } catch {
    caps.warnings.push('Missing Zone → Zone → Read permission.');
  }

  if (firstZoneId) {
    try {
      await cloudflareRequest({
        connectionId,
        operation: 'capabilities.dns',
        endpoint: `/zones/${firstZoneId}/dns_records`,
        query: { per_page: 1 },
        maxRetries: 0,
        source: 'web',
      });
      caps.dnsRead = true;
    } catch {
      caps.warnings.push(
        `Missing Zone → DNS → Read/Edit permission${firstZoneName ? ` (checked on ${firstZoneName})` : ''}. Tunnel CNAME creation will fail until granted.`,
      );
    }
  }

  if (firstAccountId) {
    try {
      await cloudflareRequest({
        connectionId,
        operation: 'capabilities.tunnels',
        endpoint: `/accounts/${firstAccountId}/cfd_tunnel`,
        query: { is_deleted: false, per_page: 1 },
        maxRetries: 0,
        source: 'web',
      });
      caps.tunnelsRead = true;
    } catch {
      caps.warnings.push('Missing Account → Cloudflare Tunnel → Read/Edit permission.');
    }

    try {
      await cloudflareRequest({
        connectionId,
        operation: 'capabilities.routes',
        endpoint: `/accounts/${firstAccountId}/teamnet/routes`,
        query: { per_page: 1 },
        maxRetries: 0,
        source: 'web',
      });
      caps.zeroTrustRoutesRead = true;
    } catch {
      // Optional capability
    }

    try {
      await cloudflareRequest({
        connectionId,
        operation: 'capabilities.access',
        endpoint: `/accounts/${firstAccountId}/access/apps`,
        query: { per_page: 1 },
        maxRetries: 0,
        source: 'web',
      });
      caps.accessRead = true;
    } catch {
      // Optional capability
    }
  } else {
    caps.warnings.push(
      'No Cloudflare account ID could be discovered. Grant Account → Account Settings → Read or Zone → Zone → Read to inspect tunnels, routes, and Access.',
    );
  }

  const { db } = ensureDatabaseReady();
  const isLimited = !caps.zonesRead || !caps.dnsRead || !caps.tunnelsRead;
  db.update(cloudflareConnections)
    .set({
      detectedCapabilitiesJson: JSON.stringify(caps),
      status: isLimited ? 'permission_limited' : 'active',
      lastValidatedAt: caps.checkedAt,
      updatedAt: caps.checkedAt,
    })
    .where(eq(cloudflareConnections.id, connectionId))
    .run();

  return caps;
}
