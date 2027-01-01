import { desc, eq, sql } from 'drizzle-orm';
import { jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  apiRequestLogs,
  cloudflareAccounts,
  cloudflareConnections,
  cloudflareTunnels,
  cloudflareZones,
  gatewayInstances,
  healthIncidents,
  healthMonitors,
  notifications,
  projectProcesses,
  projects,
  quickTunnels,
  trafficRequests,
  tunnelConnectors,
} from '@/server/database/schema';
import { getDatabaseFileSizeBytes } from '@/server/database/client';
import { detectCloudflared } from '@/server/cloudflared/manager';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const countOf = (table: Parameters<typeof db.select>[0] extends never ? never : any) => {
    const row = db.select({ cnt: sql<number>`count(*)` }).from(table).get() as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  };

  const runningProjects = db
    .select({ cnt: sql<number>`count(distinct ${projectProcesses.projectId})` })
    .from(projectProcesses)
    .where(eq(projectProcesses.status, 'running'))
    .get();

  const activeTunnels = db
    .select({ cnt: sql<number>`count(*)` })
    .from(cloudflareTunnels)
    .where(eq(cloudflareTunnels.status, 'healthy'))
    .get();

  const activeConnectors = db
    .select({ cnt: sql<number>`count(*)` })
    .from(tunnelConnectors)
    .where(eq(tunnelConnectors.status, 'connected'))
    .get();

  const runningQuickTunnels = db
    .select({ cnt: sql<number>`count(*)` })
    .from(quickTunnels)
    .where(eq(quickTunnels.status, 'running'))
    .get();

  const healthyMonitors = db
    .select({ cnt: sql<number>`count(*)` })
    .from(healthMonitors)
    .where(eq(healthMonitors.currentStatus, 'up'))
    .get();

  const downMonitors = db
    .select({ cnt: sql<number>`count(*)` })
    .from(healthMonitors)
    .where(eq(healthMonitors.currentStatus, 'down'))
    .get();

  const openIncidents = db
    .select({ cnt: sql<number>`count(*)` })
    .from(healthIncidents)
    .where(eq(healthIncidents.status, 'open'))
    .get();

  const unreadNotifs = db
    .select({ cnt: sql<number>`count(*)` })
    .from(notifications)
    .where(eq(notifications.isRead, false))
    .get();

  const avgRespRow = db
    .select({ avg: sql<number | null>`avg(${trafficRequests.totalDurationMs})` })
    .from(trafficRequests)
    .get();

  const recentTraffic = db
    .select({
      id: trafficRequests.id,
      method: trafficRequests.method,
      hostname: trafficRequests.hostname,
      path: trafficRequests.path,
      responseStatus: trafficRequests.responseStatus,
      totalDurationMs: trafficRequests.totalDurationMs,
      status: trafficRequests.status,
      createdAt: trafficRequests.createdAt,
    })
    .from(trafficRequests)
    .orderBy(desc(trafficRequests.createdAt))
    .limit(10)
    .all();

  const recentApiLogs = db
    .select({
      id: apiRequestLogs.id,
      method: apiRequestLogs.method,
      endpoint: apiRequestLogs.endpoint,
      operation: apiRequestLogs.operation,
      responseStatus: apiRequestLogs.responseStatus,
      durationMs: apiRequestLogs.durationMs,
      status: apiRequestLogs.status,
      createdAt: apiRequestLogs.createdAt,
    })
    .from(apiRequestLogs)
    .orderBy(desc(apiRequestLogs.createdAt))
    .limit(10)
    .all();

  const gateway = db
    .select()
    .from(gatewayInstances)
    .where(eq(gatewayInstances.id, 'gateway_primary'))
    .get();

  const cloudflared = detectCloudflared();

  return jsonOk({
    metrics: {
      totalProjects: countOf(projects),
      runningProjects: Number(runningProjects?.cnt ?? 0),
      cloudflareConnections: countOf(cloudflareConnections),
      cloudflareAccounts: countOf(cloudflareAccounts),
      zones: countOf(cloudflareZones),
      totalTunnels: countOf(cloudflareTunnels),
      activeTunnels: Number(activeTunnels?.cnt ?? 0),
      activeConnectors: Number(activeConnectors?.cnt ?? 0),
      quickTunnels: countOf(quickTunnels),
      runningQuickTunnels: Number(runningQuickTunnels?.cnt ?? 0),
      totalMonitors: countOf(healthMonitors),
      healthyMonitors: Number(healthyMonitors?.cnt ?? 0),
      downMonitors: Number(downMonitors?.cnt ?? 0),
      openIncidents: Number(openIncidents?.cnt ?? 0),
      totalTrafficRequests: countOf(trafficRequests),
      totalApiRequests: countOf(apiRequestLogs),
      avgTrafficDurationMs: avgRespRow?.avg ? Number(avgRespRow.avg.toFixed(1)) : null,
      dbSizeBytes: getDatabaseFileSizeBytes(),
      unreadNotifications: Number(unreadNotifs?.cnt ?? 0),
    },
    gateway: gateway ?? { status: 'stopped', listenHost: '127.0.0.1', listenPort: 9080, activeConnections: 0, droppedLogCount: 0 },
    cloudflared,
    recentTraffic,
    recentApiLogs,
  });
}
