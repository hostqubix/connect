import { desc } from 'drizzle-orm';
import { jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  accessApplications,
  accessPolicies,
  cloudflareAccounts,
  cloudflaredServices,
  cloudflareTunnels,
  cloudflareVirtualNetworks,
  cloudflareZones,
  dnsRecords,
  synchronizationRuns,
  tunnelConnectors,
  tunnelHostnames,
  tunnelRoutes,
} from '@/server/database/schema';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  return jsonOk({
    accounts: db.select().from(cloudflareAccounts).all(),
    zones: db.select().from(cloudflareZones).all(),
    tunnels: db.select().from(cloudflareTunnels).all(),
    hostnames: db.select().from(tunnelHostnames).all(),
    connectors: db.select().from(tunnelConnectors).all(),
    localConnectorServices: db.select().from(cloudflaredServices).all(),
    virtualNetworks: db.select().from(cloudflareVirtualNetworks).all(),
    routes: db.select().from(tunnelRoutes).all(),
    dnsRecords: db.select().from(dnsRecords).all(),
    accessApplications: db.select().from(accessApplications).all(),
    accessPolicies: db.select().from(accessPolicies).all(),
    syncRuns: db.select().from(synchronizationRuns).orderBy(desc(synchronizationRuns.startedAt)).limit(25).all(),
  });
}
