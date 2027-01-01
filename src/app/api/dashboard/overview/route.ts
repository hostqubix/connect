import { desc, eq, gte, sql } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { jsonOk, requireAuth } from '@/server/auth/http';
import { detectCloudflared } from '@/server/cloudflared/manager';
import { getDatabaseFileSizeBytes } from '@/server/database/client';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  apiRequestLogs,
  backgroundJobs,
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
  synchronizationStates,
  trafficRequests,
  tunnelConnectors,
} from '@/server/database/schema';
import { getAppPaths, getDirectorySizeBytes } from '@/server/storage/paths';

export const runtime = 'nodejs';

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1));
  return Number((sorted[idx] ?? 0).toFixed(1));
}

function getRangeHours(range: string): { hours: number; sliceLen: number; labelSuffix: string } {
  switch (range) {
    case '1h':
      return { hours: 1, sliceLen: 16, labelSuffix: '' };
    case '7d':
      return { hours: 24 * 7, sliceLen: 10, labelSuffix: '' };
    case '30d':
      return { hours: 24 * 30, sliceLen: 10, labelSuffix: '' };
    default:
      return { hours: 24, sliceLen: 13, labelSuffix: ':00' };
  }
}

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const rangeParam = url.searchParams.get('range') || '24h';
  const { hours, sliceLen, labelSuffix } = getRangeHours(rangeParam);
  const sinceIso = new Date(Date.now() - hours * 3_600_000).toISOString();

  const { db } = ensureDatabaseReady();
  const countOf = (table: SQLiteTable) => {
    const row = db.select({ cnt: sql<number>`count(*)` }).from(table).get();
    return Number(row?.cnt ?? 0);
  };

  const tunnelsAll = db.select().from(cloudflareTunnels).all();
  const tunnelNameMap = new Map(tunnelsAll.map((t) => [t.id, t.name]));

  const runningProjects = db
    .select({ cnt: sql<number>`count(distinct ${projectProcesses.projectId})` })
    .from(projectProcesses)
    .where(eq(projectProcesses.status, 'running'))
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

  const activeIncidents = db
    .select()
    .from(healthIncidents)
    .where(eq(healthIncidents.status, 'open'))
    .orderBy(desc(healthIncidents.startedAt))
    .limit(10)
    .all();

  const unreadNotifs = db
    .select({ cnt: sql<number>`count(*)` })
    .from(notifications)
    .where(eq(notifications.isRead, false))
    .get();

  // Range-scoped traffic records for real analytics charts (bounded for workstation memory)
  const rangeTraffic = db
    .select({
      id: trafficRequests.id,
      tunnelId: trafficRequests.tunnelId,
      method: trafficRequests.method,
      hostname: trafficRequests.hostname,
      path: trafficRequests.path,
      responseStatus: trafficRequests.responseStatus,
      totalDurationMs: trafficRequests.totalDurationMs,
      requestSizeBytes: trafficRequests.requestSizeBytes,
      responseSizeBytes: trafficRequests.responseSizeBytes,
      status: trafficRequests.status,
      createdAt: trafficRequests.createdAt,
    })
    .from(trafficRequests)
    .where(gte(trafficRequests.createdAt, sinceIso))
    .orderBy(desc(trafficRequests.createdAt))
    .limit(2000)
    .all();

  const statusCounts = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
  const durations: number[] = [];
  let bytesIn = 0;
  let bytesOut = 0;
  let errorCount = 0;

  const trafficBuckets = new Map<
    string,
    { label: string; requests: number; errors: number; bytesIn: number; bytesOut: number }
  >();
  const tunnelBuckets = new Map<string, { name: string; requests: number; errors: number }>();

  for (const r of rangeTraffic) {
    const code = r.responseStatus ?? 0;
    if (code >= 200 && code < 300) statusCounts['2xx']++;
    else if (code >= 300 && code < 400) statusCounts['3xx']++;
    else if (code >= 400 && code < 500) {
      statusCounts['4xx']++;
      errorCount++;
    } else if (code >= 500) {
      statusCounts['5xx']++;
      errorCount++;
    } else if (r.status === 'failed' || r.status === 'timeout') {
      errorCount++;
    }

    if (typeof r.totalDurationMs === 'number' && !Number.isNaN(r.totalDurationMs)) {
      durations.push(r.totalDurationMs);
    }
    bytesIn += r.requestSizeBytes ?? 0;
    bytesOut += r.responseSizeBytes ?? 0;

    const bucketKey = `${r.createdAt.slice(0, sliceLen)}${labelSuffix}`;
    const tb = trafficBuckets.get(bucketKey) ?? { label: bucketKey.replace('T', ' '), requests: 0, errors: 0, bytesIn: 0, bytesOut: 0 };
    tb.requests++;
    if (code >= 400 || r.status === 'failed' || r.status === 'timeout') tb.errors++;
    tb.bytesIn += r.requestSizeBytes ?? 0;
    tb.bytesOut += r.responseSizeBytes ?? 0;
    trafficBuckets.set(bucketKey, tb);

    const tunLabel = r.tunnelId ? tunnelNameMap.get(r.tunnelId) || 'Unknown Tunnel' : 'Direct / Unmatched';
    const tunAcc = tunnelBuckets.get(tunLabel) ?? { name: tunLabel, requests: 0, errors: 0 };
    tunAcc.requests++;
    if (code >= 400 || r.status === 'failed') tunAcc.errors++;
    tunnelBuckets.set(tunLabel, tunAcc);
  }

  durations.sort((a, b) => a - b);
  const avgDuration = durations.length > 0 ? Number((durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(1)) : null;

  // Range-scoped Cloudflare API logs for activity chart
  const rangeApiLogs = db
    .select({
      status: apiRequestLogs.status,
      isRateLimited: apiRequestLogs.isRateLimited,
      createdAt: apiRequestLogs.createdAt,
    })
    .from(apiRequestLogs)
    .where(gte(apiRequestLogs.createdAt, sinceIso))
    .orderBy(desc(apiRequestLogs.createdAt))
    .limit(2000)
    .all();

  const apiBuckets = new Map<string, { label: string; success: number; failed: number; rateLimited: number }>();
  for (const log of rangeApiLogs) {
    const key = `${log.createdAt.slice(0, sliceLen)}${labelSuffix}`;
    const ab = apiBuckets.get(key) ?? { label: key.replace('T', ' '), success: 0, failed: 0, rateLimited: 0 };
    if (log.isRateLimited || log.status === 'rate_limited') ab.rateLimited++;
    else if (log.status === 'success') ab.success++;
    else if (log.status !== 'pending') ab.failed++;
    apiBuckets.set(key, ab);
  }

  // Tunnel health breakdown
  const tunnelHealthCounts = { healthy: 0, degraded: 0, inactive: 0 };
  for (const t of tunnelsAll) {
    if (t.status === 'healthy') tunnelHealthCounts.healthy++;
    else if (t.status === 'degraded') tunnelHealthCounts.degraded++;
    else tunnelHealthCounts.inactive++;
  }

  // Background jobs summary
  const allJobs = db.select({ status: backgroundJobs.status }).from(backgroundJobs).limit(1000).all();
  const jobCounts = { completed: 0, running: 0, pending: 0, failed: 0, cancelled: 0 };
  for (const j of allJobs) {
    if (j.status === 'completed') jobCounts.completed++;
    else if (j.status === 'running') jobCounts.running++;
    else if (j.status === 'pending') jobCounts.pending++;
    else if (j.status === 'failed') jobCounts.failed++;
    else if (j.status === 'cancelled') jobCounts.cancelled++;
  }

  // Storage breakdown
  const paths = getAppPaths();
  const dbSizeBytes = getDatabaseFileSizeBytes();
  const logsSizeBytes = getDirectorySizeBytes(paths.logsDir);
  const payloadsSizeBytes = getDirectorySizeBytes(paths.payloadsDir);
  const backupsSizeBytes = getDirectorySizeBytes(paths.backupsDir);

  const recentTraffic = rangeTraffic.slice(0, 8).map((r) => ({
    id: r.id,
    method: r.method,
    hostname: r.hostname,
    path: r.path,
    responseStatus: r.responseStatus,
    totalDurationMs: r.totalDurationMs,
    status: r.status,
    createdAt: r.createdAt,
  }));

  const recentFailures = rangeTraffic
    .filter((r) => (r.responseStatus ?? 0) >= 400 || r.status === 'failed' || r.status === 'timeout')
    .slice(0, 6);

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
    .limit(8)
    .all();

  const recentNotifications = db
    .select()
    .from(notifications)
    .orderBy(desc(notifications.createdAt))
    .limit(6)
    .all();

  const syncStates = db
    .select()
    .from(synchronizationStates)
    .orderBy(desc(synchronizationStates.updatedAt))
    .limit(8)
    .all()
    .filter((s) => !s.resourceType.startsWith('sync_lease:'));

  const gateway = db
    .select()
    .from(gatewayInstances)
    .where(eq(gatewayInstances.id, 'gateway_primary'))
    .get();

  const cloudflared = detectCloudflared();

  return jsonOk({
    range: rangeParam,
    metrics: {
      totalProjects: countOf(projects),
      runningProjects: Number(runningProjects?.cnt ?? 0),
      cloudflareConnections: countOf(cloudflareConnections),
      cloudflareAccounts: countOf(cloudflareAccounts),
      zones: countOf(cloudflareZones),
      totalTunnels: tunnelsAll.length,
      activeTunnels: tunnelHealthCounts.healthy,
      degradedTunnels: tunnelHealthCounts.degraded,
      inactiveTunnels: tunnelHealthCounts.inactive,
      activeConnectors: Number(activeConnectors?.cnt ?? 0),
      quickTunnels: countOf(quickTunnels),
      runningQuickTunnels: Number(runningQuickTunnels?.cnt ?? 0),
      totalMonitors: countOf(healthMonitors),
      healthyMonitors: Number(healthyMonitors?.cnt ?? 0),
      downMonitors: Number(downMonitors?.cnt ?? 0),
      openIncidents: activeIncidents.length,
      totalTrafficRequests: countOf(trafficRequests),
      rangeTrafficRequests: rangeTraffic.length,
      requestsPerMinute: Number((rangeTraffic.length / Math.max(1, hours * 60)).toFixed(2)),
      errorRatePercent:
        rangeTraffic.length > 0 ? Number(((errorCount / rangeTraffic.length) * 100).toFixed(1)) : 0,
      bytesIn,
      bytesOut,
      totalApiRequests: countOf(apiRequestLogs),
      avgTrafficDurationMs: avgDuration,
      p50DurationMs: percentile(durations, 50),
      p95DurationMs: percentile(durations, 95),
      p99DurationMs: percentile(durations, 99),
      dbSizeBytes,
      unreadNotifications: Number(unreadNotifs?.cnt ?? 0),
    },
    charts: {
      trafficOverTime: Array.from(trafficBuckets.values()).sort((a, b) => a.label.localeCompare(b.label)),
      statusDistribution: [
        { name: '2xx', value: statusCounts['2xx'], fill: '#10b981' },
        { name: '3xx', value: statusCounts['3xx'], fill: '#18b0d4' },
        { name: '4xx', value: statusCounts['4xx'], fill: '#f59e0b' },
        { name: '5xx', value: statusCounts['5xx'], fill: '#ef4444' },
      ].filter((d) => d.value > 0),
      tunnelTraffic: Array.from(tunnelBuckets.values()).sort((a, b) => b.requests - a.requests).slice(0, 8),
      apiActivity: Array.from(apiBuckets.values()).sort((a, b) => a.label.localeCompare(b.label)),
      tunnelHealth: [
        { name: 'Healthy', value: tunnelHealthCounts.healthy, fill: '#10b981' },
        { name: 'Degraded', value: tunnelHealthCounts.degraded, fill: '#f59e0b' },
        { name: 'Inactive', value: tunnelHealthCounts.inactive, fill: '#64748b' },
      ].filter((d) => d.value > 0),
      storageBreakdown: [
        { name: 'Database', value: dbSizeBytes, fill: '#2584f0' },
        { name: 'Logs', value: logsSizeBytes, fill: '#18b0d4' },
        { name: 'Payloads', value: payloadsSizeBytes, fill: '#f59e0b' },
        { name: 'Backups', value: backupsSizeBytes, fill: '#10b981' },
      ],
      jobActivity: [
        { name: 'Completed', value: jobCounts.completed, fill: '#10b981' },
        { name: 'Running', value: jobCounts.running, fill: '#2584f0' },
        { name: 'Pending', value: jobCounts.pending, fill: '#f59e0b' },
        { name: 'Failed', value: jobCounts.failed, fill: '#ef4444' },
        { name: 'Cancelled', value: jobCounts.cancelled, fill: '#64748b' },
      ].filter((d) => d.value > 0),
    },
    gateway: gateway ?? {
      status: 'stopped',
      listenHost: '127.0.0.1',
      listenPort: 9080,
      activeConnections: 0,
      droppedLogCount: 0,
    },
    cloudflared,
    tunnelSummaries: tunnelsAll.slice(0, 6).map((t) => ({
      id: t.id,
      name: t.name,
      status: t.status,
      configSrc: t.configSrc,
      lastSyncedAt: t.lastSyncedAt,
    })),
    activeIncidents,
    recentTraffic,
    recentFailures,
    recentApiLogs,
    recentNotifications,
    syncStates,
  });
}
